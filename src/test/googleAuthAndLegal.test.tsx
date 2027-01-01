import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import PrivacyPolicyPage from "@/pages/PrivacyPolicyPage";
import TermsOfServicePage from "@/pages/TermsOfServicePage";
import { EmailReportPreview } from "@/components/EmailReportPreview";
import { HulyGlassButton } from "@/components/HulyGlassButton";

describe("Public Legal Pages (Google OAuth verification readiness)", () => {
  it("renders Privacy Policy with Google API Limited Use disclosure and RLS security details", () => {
    render(
      <MemoryRouter initialEntries={["/privacy"]}>
        <PrivacyPolicyPage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("privacy-policy-page")).toBeInTheDocument();
    expect(screen.getAllByText(/Google API Services User Data Policy/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/AES-256-GCM/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Terms of Use/i })).toHaveAttribute("href", "/terms");
  });

  it("renders Terms of Use with Google Sign-In, MCP, and Privacy Policy links", () => {
    render(
      <MemoryRouter initialEntries={["/terms"]}>
        <TermsOfServicePage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("terms-of-service-page")).toBeInTheDocument();
    expect(screen.getByText(/Connected Services/i)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Privacy Policy/i })[0]).toHaveAttribute(
      "href",
      "/privacy",
    );
  });
});

describe("Huly-styled Email Report Templates preview", () => {
  it("switches smoothly across Weekly, Daily, Task Assigned, and Welcome / SSO templates", () => {
    render(<EmailReportPreview />);
    expect(screen.getByText("Weekly Management Overview")).toBeInTheDocument();
    expect(screen.getByText("Date-wise activity (last 7 days)")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("email-template-tab-daily"));
    expect(screen.getByText("Morning Task Briefing")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("email-template-tab-assigned"));
    expect(screen.getByText("New Issue Assigned")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("email-template-tab-welcome"));
    expect(screen.getByText("Welcome to TaskFlow Pro")).toBeInTheDocument();
    expect(screen.getByText(/Google Sign-In \+ Email \/ Password/i)).toBeInTheDocument();
  });
});

describe("HulyGlassButton cursor-tracking optics", () => {
  it("tracks cursor coordinates into CSS custom properties and resets smoothly on leave", () => {
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        cb(16);
        return 1;
      });
    const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    try {
      render(
        <HulyGlassButton data-testid="glass-test-btn" variant="primary">
          Log In
        </HulyGlassButton>,
      );
      const btn = screen.getByTestId("glass-test-btn");
      vi.spyOn(btn, "getBoundingClientRect").mockReturnValue({
        left: 100,
        top: 200,
        width: 300,
        height: 44,
        right: 400,
        bottom: 244,
        x: 100,
        y: 200,
        toJSON: () => ({}),
      });

      expect(btn.style.getPropertyValue("--gx")).toBe("16.00%");

      fireEvent.mouseMove(btn, { clientX: 355, clientY: 222 });
      const movedX = parseFloat(btn.style.getPropertyValue("--gx"));
      expect(btn.dataset.glassHover).toBe("true");
      expect(movedX).toBeGreaterThan(70);

      fireEvent.mouseLeave(btn);
      expect(btn.dataset.glassHover).toBe("false");
      const resetX = parseFloat(btn.style.getPropertyValue("--gx"));
      expect(resetX).toBeLessThan(20);
    } finally {
      rafSpy.mockRestore();
      cancelSpy.mockRestore();
    }
  });
});
