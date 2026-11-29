// Configuration UI : thèmes et widgets configurables

const THEME_KEY = "ecasa-theme";
const WIDGETS_KEY = "ecasa-widgets";

const THEMES = {
  auto: { label: "Automatique", primary: null },
  slate: { label: "Ardoise", primary: "#58657e" },
  ocean: { label: "Océan", primary: "#4a90d9" },
  sunrise: { label: "Aube", primary: "#e67e22" },
  forest: { label: "Forêt", primary: "#27ae60" },
  pink: { label: "Rose", primary: "#e91e63" },
};

// Initialise les thèmes
export function initTheme() {
  const savedTheme = localStorage.getItem(THEME_KEY) || "auto";
  applyTheme(savedTheme);
}

// Applique un thème
export function applyTheme(themeName) {
  const html = document.documentElement;
  html.classList.remove(...Object.keys(THEMES).map(k => `theme-${k}`));
  
  if (themeName !== "auto") {
    html.classList.add(`theme-${themeName}`);
  }
  
  localStorage.setItem(THEME_KEY, themeName);
}

// Récupère le thème actuel
export function getCurrentTheme() {
  return localStorage.getItem(THEME_KEY) || "auto";
}

// Initialise la configuration des widgets
export function initWidgetConfig() {
  const saved = localStorage.getItem(WIDGETS_KEY);
  return saved ? JSON.parse(saved) : {};
}

// Sauvegarde la configuration des widgets
export function saveWidgetConfig(config) {
  localStorage.setItem(WIDGETS_KEY, JSON.stringify(config));
}

// Met à jour la visibilité d'un widget
export function toggleWidgetVisibility(id, visible) {
  const config = initWidgetConfig();
  config[id] = visible;
  saveWidgetConfig(config);
  
  const card = document.querySelector(`[data-widget-id="${id}"]`);
  if (card) {
    if (visible) {
      card.classList.remove("widget-hidden");
    } else {
      card.classList.add("widget-hidden");
    }
  }
}

// Crée le sélecteur de thème
export function createThemeSelector(container) {
  const current = getCurrentTheme();
  const options = Object.entries(THEMES).map(([key, theme]) => {
    const selected = key === current ? " selected" : "";
    return `<option value="${key}"${selected}>${theme.label}</option>`;
  }).join("");
  
  container.innerHTML = `
    <div class="theme-selector">
      <select id="themeSelect">${options}</select>
    </div>
  `;
  
  const select = container.querySelector("#themeSelect");
  select.addEventListener("change", (e) => {
    applyTheme(e.target.value);
  });
}

// Créer les handles de glisser-déposer pour les widgets
export function initWidgetDrag() {
  const cards = document.querySelectorAll(".widget-card");
  cards.forEach((card) => {
    const handle = card.querySelector(".widget-handle");
    if (!handle) {
      const newHandle = document.createElement("div");
      newHandle.className = "widget-handle";
      newHandle.innerHTML = "≡";
      handle = newHandle;
      card.appendChild(handle);
    }
    
    handle.style.display = "flex";
    handle.style.visibility = "visible";
  });
}