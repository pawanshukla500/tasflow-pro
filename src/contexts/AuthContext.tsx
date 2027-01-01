import { createContext, useContext, useEffect, useState, useRef, ReactNode, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables, Enums } from "@/integrations/supabase/types";
import {
  firebaseSignIn,
  firebaseSignInWithGoogle,
  consumeFirebaseGoogleRedirectResult,
  firebaseSignUpOrSignIn,
  firebaseSignOutUser,
  subscribeFirebaseAuth,
  getFirebaseIdToken,
} from "@/integrations/firebase/auth";
import { bridgeFirebaseToSupabase, registerOrganizationViaEdge } from "@/lib/authBridge";
import { getFirebaseAuth } from "@/integrations/firebase/client";
import {
  hasFullAccess,
  isDepartmentManager,
  isHRMember,
  isManagerOrAbove,
  resolveAccessScope,
  type AccessScope,
} from "@/lib/accessControl";

export type AppRole = Enums<"app_role">;

export interface Organization {
  id: string;
  name: string;
  slug: string;
  domain: string | null;
  domain_type: string;
  settings: Record<string, unknown>;
}

export interface AuthUser {
  id: string;
  email: string;
  profile: Tables<"profiles"> | null;
  organization: Organization | null;
  /** True only when profile & roles loaded cleanly and confirm no organization/roles exist yet. */
  needsOrganization?: boolean;
  roles: AppRole[];
  managedDepartments: string[];
  departmentName: string | null;
}

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signInWithGoogle: (options?: {
    loginHint?: string;
  }) => Promise<{ redirected: boolean; needsOrganization: boolean; email: string; name: string }>;
  signUp: (email: string, password: string, name: string) => Promise<void>;
  registerOrganization: (params: {
    orgName: string;
    domain?: string;
    domainType: "custom" | "public";
    allowPublicEmail?: boolean;
  }) => Promise<void>;
  /** Sign up (or sign in if email exists) then create organization — used on Register Org tab. */
  registerOrganizationWithAccount: (params: {
    email: string;
    password: string;
    name: string;
    orgName: string;
    domain?: string;
    domainType: "custom" | "public";
    allowPublicEmail?: boolean;
  }) => Promise<void>;
  signOut: () => Promise<void>;
  isAdminOrMD: boolean;
  isDeptManager: boolean;
  isHR: boolean;
  isOrgAdmin: boolean;
  /** System Admin + Managing Director — full org access */
  hasFullAccess: boolean;
  /** HOD / Team Leader */
  isManager: boolean;
  /** Manager, HR, or leadership */
  isManagerOrAbove: boolean;
  managedDepartments: string[];
  accessScope: AccessScope;
  canManageDept: (deptId: string) => boolean;
  refetchProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const authActionInFlightRef = useRef(false);
  const lastBridgedUidRef = useRef<string | null>(null);
  const deferredFbUserRef = useRef<{
    uid: string;
    email: string | null;
    displayName: string | null;
    getIdToken: (forceRefresh?: boolean) => Promise<string>;
  } | null>(null);

  const fetchUserData = useCallback(async (userId: string, email: string) => {
    const [profileRes, rolesRes, deptMgrRes] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", userId).maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", userId),
      supabase.from("department_managers").select("department_id").eq("user_id", userId),
    ]);

    const roles = (rolesRes.data || []).map((r) => r.role);
    const managedDepts = (deptMgrRes.data || []).map((d) => d.department_id);

    let departmentName: string | null = null;
    if (profileRes.data?.department_id) {
      const { data: dept } = await supabase
        .from("departments")
        .select("name")
        .eq("id", profileRes.data.department_id)
        .maybeSingle();
      departmentName = dept?.name ?? null;
    }

    let organization: Organization | null = null;
    const orgId = (profileRes.data as { organization_id?: string } | null)?.organization_id;
    if (orgId) {
      const { data: org, error: orgErr } = await supabase
        .from("organizations")
        .select("id, name, slug, domain, domain_type, settings")
        .eq("id", orgId)
        .maybeSingle();
      if (!orgErr && org) organization = org as Organization;
    }

    // Only flag workspace onboarding when profile & role lookups succeeded and confirm no org assignment.
    // A transient organizations/profiles lookup error must not misroute existing org members to onboarding.
    const needsOrganization =
      !profileRes.error && !rolesRes.error && !orgId && roles.length === 0;

    const nextUser: AuthUser = {
      id: userId,
      email,
      profile: profileRes.data,
      organization,
      needsOrganization,
      roles,
      managedDepartments: managedDepts,
      departmentName,
    };
    setUser(nextUser);
    return nextUser;
  }, []);

  const replayDeferredAuthIfNeeded = useCallback(async () => {
    const pending = deferredFbUserRef.current;
    if (!pending) return;
    deferredFbUserRef.current = null;
    if (pending.uid === lastBridgedUidRef.current) return;
    try {
      setLoading(true);
      const idToken = await pending.getIdToken();
      const { userId } = await bridgeFirebaseToSupabase(idToken, {
        email: pending.email,
        name: pending.displayName,
        firebaseUid: pending.uid,
      });
      lastBridgedUidRef.current = pending.uid;
      await fetchUserData(userId, pending.email || "");
    } catch (err) {
      console.error("Deferred auth replay error:", err);
    } finally {
      setLoading(false);
    }
  }, [fetchUserData]);

  useEffect(() => {
    let active = true;
    let bootSettled = false;

    // Failsafe remains armed until auth initialization + bridging finishes (or times out),
    // preventing indefinite loading while never interrupting an active explicit sign-in flow.
    const bootTimer = window.setTimeout(() => {
      if (!bootSettled && active && !authActionInFlightRef.current) {
        bootSettled = true;
        console.warn("Auth initialization timed out; falling back to signed-out state.");
        setLoading(false);
      }
    }, 6000);

    const finishBoot = () => {
      if (!bootSettled) {
        bootSettled = true;
        window.clearTimeout(bootTimer);
      }
    };

    // Consume any redirect-based Google sign-in result before subscribing
    void consumeFirebaseGoogleRedirectResult();

    const unsubFirebase = subscribeFirebaseAuth(async (fbUser) => {
      if (!active) return;

      if (!fbUser) {
        lastBridgedUidRef.current = null;
        deferredFbUserRef.current = null;
        setUser(null);
        finishBoot();
        setLoading(false);
        return;
      }

      if (fbUser.uid === lastBridgedUidRef.current) {
        finishBoot();
        setLoading(false);
        return;
      }

      // Avoid double-bridging when an explicit signIn / signInWithGoogle / signUp / register flow is running,
      // clear bootTimer so it cannot end loading mid-auth, and store fbUser for replay if the explicit flow fails.
      if (authActionInFlightRef.current) {
        finishBoot();
        deferredFbUserRef.current = fbUser;
        return;
      }

      try {
        setLoading(true);
        const idToken = await fbUser.getIdToken();
        const { userId } = await bridgeFirebaseToSupabase(idToken, {
          email: fbUser.email,
          name: fbUser.displayName,
          firebaseUid: fbUser.uid,
        });
        if (!active) return;
        lastBridgedUidRef.current = fbUser.uid;
        deferredFbUserRef.current = null;
        await fetchUserData(userId, fbUser.email || "");
      } catch (err) {
        console.error("Auth bridge error:", err);
        if (active) setUser(null);
      } finally {
        finishBoot();
        if (active) setLoading(false);
      }
    });

    return () => {
      active = false;
      window.clearTimeout(bootTimer);
      unsubFirebase();
    };
  }, [fetchUserData]);

  const signIn = async (email: string, password: string) => {
    authActionInFlightRef.current = true;
    setLoading(true);
    let succeeded = false;
    try {
      await firebaseSignIn(email, password);
      const idToken = await getFirebaseIdToken(true);
      if (!idToken) throw new Error("Failed to get Firebase token");
      const fbUser = getFirebaseAuth()?.currentUser;
      const { userId } = await bridgeFirebaseToSupabase(idToken, {
        email,
        name: fbUser?.displayName,
        firebaseUid: fbUser?.uid,
      });
      if (fbUser?.uid) lastBridgedUidRef.current = fbUser.uid;
      deferredFbUserRef.current = null;
      await fetchUserData(userId, email);
      succeeded = true;
    } finally {
      authActionInFlightRef.current = false;
      setLoading(false);
      if (!succeeded && deferredFbUserRef.current) {
        void replayDeferredAuthIfNeeded();
      }
    }
  };

  const signInWithGoogle = async (options?: { loginHint?: string }) => {
    authActionInFlightRef.current = true;
    setLoading(true);
    let succeeded = false;
    try {
      const fbUser = await firebaseSignInWithGoogle(options);
      if (!fbUser) {
        succeeded = true;
        return { redirected: true, needsOrganization: false, email: "", name: "" };
      }
      const idToken = await fbUser.getIdToken(true);
      const email = fbUser.email || "";
      const name = fbUser.displayName || email.split("@")[0] || "User";
      const { userId } = await bridgeFirebaseToSupabase(idToken, {
        email,
        name,
        firebaseUid: fbUser.uid,
      });
      lastBridgedUidRef.current = fbUser.uid;
      deferredFbUserRef.current = null;
      const loaded = await fetchUserData(userId, email);
      succeeded = true;
      return {
        redirected: false,
        needsOrganization: loaded.needsOrganization,
        email,
        name,
      };
    } finally {
      authActionInFlightRef.current = false;
      setLoading(false);
      if (!succeeded && deferredFbUserRef.current) {
        void replayDeferredAuthIfNeeded();
      }
    }
  };

  const signUp = async (email: string, password: string, name: string) => {
    authActionInFlightRef.current = true;
    setLoading(true);
    let succeeded = false;
    try {
      await firebaseSignUpOrSignIn(email, password, name);
      const idToken = await getFirebaseIdToken(true);
      if (!idToken) throw new Error("Failed to get Firebase token");
      const fbUser = getFirebaseAuth()?.currentUser;
      const { userId } = await bridgeFirebaseToSupabase(idToken, {
        email,
        name,
        firebaseUid: fbUser?.uid,
      });
      if (fbUser?.uid) lastBridgedUidRef.current = fbUser.uid;
      deferredFbUserRef.current = null;
      await fetchUserData(userId, email);
      succeeded = true;
    } finally {
      authActionInFlightRef.current = false;
      setLoading(false);
      if (!succeeded && deferredFbUserRef.current) {
        void replayDeferredAuthIfNeeded();
      }
    }
  };

  const registerOrganizationWithAccount = async (params: {
    email: string;
    password: string;
    name: string;
    orgName: string;
    domain?: string;
    domainType: "custom" | "public";
    allowPublicEmail?: boolean;
  }) => {
    authActionInFlightRef.current = true;
    let succeeded = false;
    try {
      const { email, password, name, orgName, domain, domainType, allowPublicEmail } = params;
      await firebaseSignUpOrSignIn(email, password, name);
      const idToken = await getFirebaseIdToken(true);
      if (!idToken) throw new Error("Failed to get Firebase token");
      const fbUser = getFirebaseAuth()?.currentUser;

      // Server-side registration first: RLS blocks clients from granting roles
      await registerOrganizationViaEdge(idToken, { orgName, domain, domainType, allowPublicEmail });

      const { userId } = await bridgeFirebaseToSupabase(idToken, { email, name, firebaseUid: fbUser?.uid });
      if (fbUser?.uid) lastBridgedUidRef.current = fbUser.uid;
      deferredFbUserRef.current = null;
      await fetchUserData(userId, email);
      succeeded = true;
    } finally {
      authActionInFlightRef.current = false;
      if (!succeeded && deferredFbUserRef.current) {
        void replayDeferredAuthIfNeeded();
      }
    }
  };

  const registerOrganization = async (params: {
    orgName: string;
    domain?: string;
    domainType: "custom" | "public";
    allowPublicEmail?: boolean;
  }) => {
    authActionInFlightRef.current = true;
    let succeeded = false;
    try {
      const idToken = await getFirebaseIdToken(true);
      if (!idToken) throw new Error("Not signed in — sign in with Firebase first");
      const fbUser = getFirebaseAuth()?.currentUser;
      if (!fbUser) throw new Error("Not signed in");

      await registerOrganizationViaEdge(idToken, params);
      const { userId } = await bridgeFirebaseToSupabase(idToken, {
        email: fbUser.email,
        name: fbUser.displayName,
        firebaseUid: fbUser.uid,
      });
      lastBridgedUidRef.current = fbUser.uid;
      deferredFbUserRef.current = null;
      await fetchUserData(userId, fbUser.email || "");
      succeeded = true;
    } finally {
      authActionInFlightRef.current = false;
      if (!succeeded && deferredFbUserRef.current) {
        void replayDeferredAuthIfNeeded();
      }
    }
  };

  const signOut = async () => {
    lastBridgedUidRef.current = null;
    deferredFbUserRef.current = null;
    setUser(null);
    setLoading(false);
    try {
      await firebaseSignOutUser();
    } catch (e) {
      console.warn("Firebase signOut:", e);
    }
    try {
      await supabase.auth.signOut({ scope: "local" });
    } catch (e) {
      console.warn("Supabase signOut:", e);
    }
    Object.keys(localStorage)
      .filter((k) => k.startsWith("sb-") && k.endsWith("-auth-token"))
      .forEach((k) => localStorage.removeItem(k));
    sessionStorage.clear();
  };

  const refetchProfile = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) await fetchUserData(session.user.id, session.user.email || "");
  };

  const roles = user?.roles ?? [];
  const isAdminOrMD = hasFullAccess(roles);
  const isDeptManager = isDepartmentManager(roles);
  const isHR = isHRMember(roles);
  const isOrgAdmin = isAdminOrMD;
  const managedDepartments = user?.managedDepartments ?? [];
  const accessScope = resolveAccessScope(user);
  const canManageDept = (deptId: string) => isAdminOrMD || managedDepartments.includes(deptId);

  return (
    <AuthContext.Provider value={{
      user, loading, signIn, signInWithGoogle, signUp, registerOrganization, registerOrganizationWithAccount, signOut,
      isAdminOrMD, isDeptManager, isHR, isOrgAdmin,
      hasFullAccess: isAdminOrMD,
      isManager: isDeptManager,
      isManagerOrAbove: isManagerOrAbove(roles),
      managedDepartments,
      accessScope,
      canManageDept, refetchProfile,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
