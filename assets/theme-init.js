(() => {
  try {
    const stored = window.localStorage.getItem("pgbook-theme");
    if (stored === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
      const meta = document.getElementById("theme-color-meta");
      if (meta) meta.setAttribute("content", "#13161c");
    }

    if (window.localStorage.getItem("pgbook-sidebar-collapsed") === "true") {
      document.documentElement.classList.add("sidebar-collapsed");
    }
  } catch {
    // Storage access may be restricted; fall back to default light theme.
  }
})();
