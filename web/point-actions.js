// What the controls above the point list and in the title bar do: the More … and Areas menus,
// the views, the areas ticked. Each draws the page anew.

import { render, state } from "./store.js";

/** Opens the menu of that name, or closes it when it is the open one. */
const toggleMenu = (name) => () => {
  state.menu = state.menu === name ? null : name;
  render();
};

export const pointActions = {
  "more-menu": toggleMenu("more"),
  "areas-menu": toggleMenu("areas"),
  "area-list-menu": toggleMenu("area-list"),
  "point-view": (element) => {
    state.pointView = element.dataset.view;
    render();
  },
  "point-area": (element) => {
    const { area } = element.dataset;
    state.pointAreas = state.pointAreas.includes(area) ? state.pointAreas.filter((one) => one !== area) : [...state.pointAreas, area];
    render();
  },
};
