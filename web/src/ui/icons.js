const paths = {
  home: "M3.5 10L12 3l8.5 7v9a2 2 0 0 1-2 2H15v-7H9v7H5.5a2 2 0 0 1-2-2Z",
  bookmark: "M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4z",
  case: "M4 7h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm4 0V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M2 12q10 4 20 0M12 13.8V16",
  file: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 0v6h6M8 13h8M8 17h5",
  pen: "M13 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M17 4a2.6 2.6 0 0 1 3.7 3.7L12 16l-4 1 1-4Z",
  chat: "M8 20l-5 2 1.4-5A9.25 9.25 0 1 1 8 20ZM8 10h8M8 14h5",
  layers: "m12 3 10 5-10 5L2 8l10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5",
  right: "m9 6 6 6-6 6",
  plus: "M12 5v14M5 12h14",
  close: "M5 5l14 14M19 5 5 19",
  menu: "M3 5h18M3 12h18M3 19h18",
  moon: "M20.8 13.6A9 9 0 0 1 10.4 3.2 9 9 0 1 0 20.8 13.6z",
  sun: "M12 2v2M12 20v2M2 12h2M20 12h2M4.95 5l1.4 1.4M17.65 17.6l1.4 1.4M4.95 19l1.4-1.4M17.65 6.4l1.4-1.4M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z",
  monitor: "M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 18v3m-4 0h8",
  doc: "M9 6h12M9 12h12M9 18h12M2 5l1.5 1.5L6 4M2 11l1.5 1.5L6 10M2 17l1.5 1.5L6 16",
};

export const icon = name => `<svg class="symbol" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
