// تغییر تم (تیره / روشن) با انیمیشن دایره‌ای از محل دکمه
(function () {
  "use strict";
  var KEY = "arzem_theme_v1";
  var root = document.documentElement;
  var btn = document.getElementById("themeToggle");
  var meta = document.querySelector('meta[name="theme-color"]');
  var reduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

  function isLight() { return root.getAttribute("data-theme") === "light"; }

  function refreshLabel() {
    if (!btn) return;
    var text = typeof window.t === "function" ? window.t(isLight() ? "theme_to_dark" : "theme_to_light") : "";
    btn.setAttribute("aria-label", text);
    btn.setAttribute("title", text);
    btn.setAttribute("aria-pressed", isLight() ? "true" : "false");
  }

  function apply(mode) {
    if (mode === "light") root.setAttribute("data-theme", "light");
    else root.removeAttribute("data-theme");
    try { localStorage.setItem(KEY, mode); } catch (e) {}
    if (meta) meta.setAttribute("content", mode === "light" ? "#f6f3ec" : "#08090c");
    refreshLabel();
  }

  function toggle(x, y) {
    var next = isLight() ? "dark" : "light";
    var canReveal = typeof document.startViewTransition === "function" && !reduce.matches;
    if (!canReveal) {
      // مرورگرهای قدیمی‌تر: محو شدن نرم رنگ‌ها
      root.classList.add("theme-fade");
      apply(next);
      setTimeout(function () { root.classList.remove("theme-fade"); }, 520);
      return;
    }
    var radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    var vt = document.startViewTransition(function () { apply(next); });
    vt.ready.then(function () {
      root.animate(
        { clipPath: ["circle(0px at " + x + "px " + y + "px)", "circle(" + radius + "px at " + x + "px " + y + "px)"] },
        { duration: 650, easing: "cubic-bezier(.4,0,.2,1)", pseudoElement: "::view-transition-new(root)" }
      );
    }).catch(function () {});
  }

  if (meta && isLight()) meta.setAttribute("content", "#f6f3ec");
  refreshLabel();

  if (btn) {
    btn.addEventListener("click", function () {
      var r = btn.getBoundingClientRect();
      btn.classList.remove("pulse"); void btn.offsetWidth; btn.classList.add("pulse");
      toggle(r.left + r.width / 2, r.top + r.height / 2);
    });
    btn.addEventListener("animationend", function () { btn.classList.remove("pulse"); });
  }

  // با عوض شدن زبان، متن دکمه هم عوض شود
  var prevSetLang = window.setLang;
  if (typeof prevSetLang === "function") {
    window.setLang = function () { var out = prevSetLang.apply(this, arguments); refreshLabel(); return out; };
  }
})();
