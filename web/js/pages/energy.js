// Page : suivi de la consommation électrique des pièces (Wiser).
// Affiche des graphiques en barres empilées par période (jour / semaine / mois / année).

import { get } from "../api.js";
import { barChart } from "../charts.js";
import { icon } from "../icons.js";
import { store } from "../state.js";

const PERIODS = ["day", "week", "month", "year"];

let currentPeriod = "day";
let roomOptions = [];

function periodButtons() {
  const container = document.createElement("div");
  container.className = "period-buttons";
  PERIODS.forEach(p => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.period = p;
    btn.textContent = p.charAt(0).toUpperCase() + p.slice(1);
    btn.classList.toggle("active", p === currentPeriod);
    btn.addEventListener("click", () => {
      currentPeriod = p;
      renderEnergy();
      document.querySelectorAll(".period-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
    });
    container.appendChild(btn);
  });
  return container;
}

function roomSelect() {
  const select = document.createElement("select");
  select.className = "select";
  roomOptions.forEach(r => {
    const opt = document.createElement("option");
    opt.value = r.id;
    opt.textContent = r.name;
    if (String(store.state?.roomId) === String(r.id)) opt.selected = true;
    select.appendChild(opt);
  });
  return select;
}

async function loadRooms() {
  // Récupérer la liste des pièces depuis le store (déjà connue) ou demander au serveur
  // Pour l'instant on utilise les rooms déjà présentes dans le store
  const rooms = store.state?.rooms || [];
  roomOptions = rooms.map(r => ({
    id: r.id,
    name: r.name,
    // on associe aussi l'id d'actuateur Wiser si connu
    wiserActuatorId: r.wiserActuatorId ?? null,
  }));
  renderEnergy();
}

async function renderEnergy() {
  const period = currentPeriod;
  const data = await get(`/api/energy/history?period=${period}`);

  // Construire les séries : pour chaque pièce, total kWh sur la période
  const series = roomOptions.map(room => {
    const roomId = room.id;
    // on cherche les relevés d'énergie pour cet actuator id
    const entries = (data[period] || []).filter(e => String(e.device_id || e.d) === String(roomId));
    const total = entries.reduce((sum, e) => sum + (Number(e.total_kwh || e.e || 0) || 0), 0);
    return {
      key: room.name,
      label: room.name,
      color: getComputedStyle(document.documentElement).getPropertyValue(`--series-${roomOptions.indexOf(room)+1}`) || "#4e79a7",
      values: [total] // barChart s'attend à un tableau de valeurs par label (ici on n'a qu'une valeur par période)
    };
  });

  const canvas = document.getElementById("energyCanvas");
  if (!canvas) {
    const main = document.getElementById("view");
    const newDiv = document.createElement("div");
    newDiv.id = "energyCanvas";
    newDiv.style.marginTop = "1rem";
    main.appendChild(newDiv);
  }
  // Nettoyer ancien canvas si nécessaire
  const old = document.getElementById("energyCanvas");
  if (old && old.parentNode) old.parentNode.removeChild(old);

  // Utiliser le barChart existant avec une seule série par room
  const wrapper = document.createElement("div");
  wrapper.innerHTML = barChart({
    labels: [period.charAt(0).toUpperCase() + period.slice(1)], // ["Jour"], ["Semaine"] etc.
    series: series,
    unit: "kWh",
    ariaLabel: `Consommation ${period.charAt(0).toUpperCase() + period.slice(1)} – Pieces`
  });
  // insérer le wrapper après le sélecteur de pièce
  const energySection = document.getElementById("energySection") || document.getElementById("view");
  if (!document.getElementById("energySection")) {
    const newSection = document.createElement("section");
    newSection.id = "energySection";
    newSection.className = "mt-2";
    newSection.appendChild(wrapper);
    document.getElementById("view").appendChild(newSection);
  } else {
    document.getElementById("energySection").appendChild(wrapper);
  }
}

// Initialisation au chargement
window.addEventListener("load", () => {
  loadRooms();
});

// Exposer pour le menu
window.energyPage = { renderEnergy, loadRooms };
