// Site-wide settings.
export const config = {
  repo: "https://github.com/igarinpiano/pre-tokuhen",
  // Public URL of the timetable data (used by the Shortcut).
  dataUrl: "https://igarinpiano.github.io/pre-tokuhen/data/timetable.json",
  // iCloud link of the finished Shortcut. Leave null until it exists.
  shortcutUrl: null,
  // Guide for building the Shortcut.
  shortcutGuide: "https://github.com/igarinpiano/pre-tokuhen/blob/main/docs/shortcut.md",
  // Issue form used by the "Report" button (.github/ISSUE_TEMPLATE/report.yml).
  issueTemplate: "report.yml",
  // Notifications (beta, shown with ?beta=1): the server in worker/ and its public VAPID key.
  // Leave either null to hide the feature.
  pushServer: "https://tokuhen-push.igarin1211-3d6.workers.dev",
  pushPublicKey: "BF51eG2pHEoVi4ffLbe9PR-974_vodl6UkmoUZhOVdlHWFfVGDfcNrIxC0Cgg-UrMNP9D-whtVNHttoWcsZORbU",
};
