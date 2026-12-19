/* ==========================================================================
   ALD CoreLedger — Interactive Prototype Logic
   Pure vanilla JS: view switching, password toggles, PIN masking,
   inline validation, branded splash transition, and mobile sidebar drawer.
   ========================================================================== */

(function () {
  "use strict";

  const EYE_OPEN = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </svg>`;

  const EYE_OFF = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
      <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
      <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
      <path d="m2 2 20 20" />
    </svg>`;

  // Elements
  const splash = document.getElementById("ald-splash");
  const authScreen = document.getElementById("auth-screen");
  const dashboardPreview = document.getElementById("dashboard-preview");
  const alertBox = document.getElementById("auth-alert");
  const yearEl = document.getElementById("year");

  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  // Smooth branded splash fade-out
  window.addEventListener("DOMContentLoaded", () => {
    setTimeout(() => {
      if (splash) splash.classList.add("is-hidden");
    }, 320);
  });

  // Alert helper
  function showAlert(message, type) {
    if (!alertBox) return;
    alertBox.textContent = message;
    alertBox.className = `ald-alert ald-alert--${type || "error"}`;
  }

  function clearAlert() {
    if (!alertBox) return;
    alertBox.classList.add("hidden");
    alertBox.textContent = "";
  }

  // Switch between auth views
  const views = {
    signin: document.getElementById("view-signin"),
    forgot: document.getElementById("view-forgot"),
    signup: document.getElementById("view-signup"),
  };

  function setAuthView(name) {
    clearAlert();
    Object.entries(views).forEach(([key, el]) => {
      if (!el) return;
      el.classList.toggle("hidden", key !== name);
    });
    const activeEl = views[name];
    if (activeEl) {
      const firstInput = activeEl.querySelector("input");
      if (firstInput) firstInput.focus({ preventScroll: true });
    }
  }

  document.querySelectorAll("[data-go-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setAuthView(btn.getAttribute("data-go-view"));
    });
  });

  // Initialize & handle accessible password toggles
  document.querySelectorAll("[data-toggle-password]").forEach((btn) => {
    const targetId = btn.getAttribute("data-toggle-password");
    const input = document.getElementById(targetId);
    if (!input) return;

    btn.innerHTML = EYE_OPEN;

    btn.addEventListener("click", () => {
      const isHidden = input.type === "password";
      input.type = isHidden ? "text" : "password";
      btn.setAttribute("aria-pressed", String(isHidden));
      btn.setAttribute(
        "aria-label",
        isHidden
          ? btn.getAttribute("aria-label").replace("Show", "Hide")
          : btn.getAttribute("aria-label").replace("Hide", "Show")
      );
      btn.innerHTML = isHidden ? EYE_OFF : EYE_OPEN;
      input.focus({ preventScroll: true });
    });
  });

  // Digits-only enforcement on 4-digit Recovery PIN
  const pinInput = document.getElementById("rec-pin");
  if (pinInput) {
    pinInput.addEventListener("input", () => {
      pinInput.value = pinInput.value.replace(/\D/g, "").slice(0, 4);
    });
  }

  // Simulated validation handlers (connect these to your real API endpoints)
  const signInForm = document.getElementById("form-signin");
  if (signInForm) {
    signInForm.addEventListener("submit", (e) => {
      e.preventDefault();
      clearAlert();
      const username = document.getElementById("login-username").value.trim();
      const password = document.getElementById("login-password").value;

      if (!username || !password) {
        showAlert("Please enter both your username and password.", "error");
        return;
      }

      // Demo feedback only — does not transmit credentials anywhere
      showAlert(
        "Design prototype validated. Connect this form to your existing /api/auth/login endpoint — or click 'Preview Theme' below to inspect the responsive dashboard shell.",
        "success"
      );
    });
  }

  const forgotForm = document.getElementById("form-forgot");
  if (forgotForm) {
    forgotForm.addEventListener("submit", (e) => {
      e.preventDefault();
      clearAlert();
      const username = document.getElementById("rec-username").value.trim();
      const pin = document.getElementById("rec-pin").value.trim();
      const newPassword = document.getElementById("rec-new-password").value;

      if (!username) {
        showAlert("Please enter the Administrator username.", "error");
        return;
      }
      if (!/^\d{4}$/.test(pin)) {
        showAlert("Recovery PIN must be exactly 4 digits.", "error");
        return;
      }
      if (newPassword.length < 6) {
        showAlert("New password must be at least 6 characters long.", "error");
        return;
      }

      showAlert(
        "Recovery form validated (preview mode). Connect to your existing admin password reset endpoint in production.",
        "success"
      );
    });
  }

  const signUpForm = document.getElementById("form-signup");
  if (signUpForm) {
    signUpForm.addEventListener("submit", (e) => {
      e.preventDefault();
      clearAlert();
      const fullName = document.getElementById("reg-fullname").value.trim();
      const username = document.getElementById("reg-username").value.trim();
      const password = document.getElementById("reg-password").value;
      const confirm = document.getElementById("reg-confirm-password").value;

      if (!fullName || !username) {
        showAlert("Please enter your full name and a unique username.", "error");
        return;
      }
      if (password.length < 6) {
        showAlert("Password must be at least 6 characters long.", "error");
        return;
      }
      if (password !== confirm) {
        showAlert("Passwords do not match. Please re-enter carefully.", "error");
        return;
      }

      showAlert(
        "Registration request validated (preview mode). New accounts require Administrator approval before access.",
        "success"
      );
    });
  }

  // Dashboard theme preview toggle & mobile drawer
  const openPreviewBtn = document.getElementById("btn-open-preview");
  const exitPreviewBtns = [
    document.getElementById("btn-exit-preview"),
    document.getElementById("btn-exit-preview-top"),
  ];
  const sidebar = document.getElementById("sidebar");
  const backdrop = document.getElementById("sidebar-backdrop");
  const menuBtn = document.getElementById("btn-menu");
  const pageTitle = document.getElementById("dashboard-page-title");

  function setDrawer(open) {
    if (!sidebar || !backdrop || !menuBtn) return;
    sidebar.classList.toggle("is-open", open);
    backdrop.classList.toggle("is-open", open);
    menuBtn.setAttribute("aria-expanded", String(open));
  }

  function showDashboard(show) {
    if (!authScreen || !dashboardPreview) return;
    authScreen.classList.toggle("hidden", show);
    dashboardPreview.classList.toggle("hidden", !show);
    setDrawer(false);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  if (openPreviewBtn) openPreviewBtn.addEventListener("click", () => showDashboard(true));
  exitPreviewBtns.forEach((btn) => {
    if (btn) btn.addEventListener("click", () => showDashboard(false));
  });

  if (menuBtn) {
    menuBtn.addEventListener("click", () => {
      setDrawer(!sidebar.classList.contains("is-open"));
    });
  }
  if (backdrop) {
    backdrop.addEventListener("click", () => setDrawer(false));
  }

  // Keyboard Escape closes mobile drawer
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && sidebar && sidebar.classList.contains("is-open")) {
      setDrawer(false);
    }
  });

  // Sample sidebar active state
  document.querySelectorAll(".ald-nav-item[data-nav-title]").forEach((item) => {
    item.addEventListener("click", () => {
      document.querySelectorAll(".ald-nav-item[data-nav-title]").forEach((el) => {
        el.classList.remove("is-active");
      });
      item.classList.add("is-active");
      if (pageTitle) pageTitle.textContent = item.getAttribute("data-nav-title");
      setDrawer(false);
    });
  });

  // Sample table search filter
  const searchInput = document.getElementById("sample-search");
  const tableBody = document.getElementById("sample-table-body");
  if (searchInput && tableBody) {
    searchInput.addEventListener("input", () => {
      const q = searchInput.value.trim().toLowerCase();
      Array.from(tableBody.rows).forEach((row) => {
        const match = row.textContent.toLowerCase().includes(q);
        row.style.display = match ? "" : "none";
      });
    });
  }
})();
