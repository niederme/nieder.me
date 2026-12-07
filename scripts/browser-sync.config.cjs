// Used by the live previews in the Makefile: browser-sync start --config scripts/browser-sync.config.cjs
module.exports = {
  middleware: [require("./dev-routes.cjs")],
};
