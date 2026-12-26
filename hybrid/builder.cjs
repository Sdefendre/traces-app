// Opt-in packaging. The regular release pipeline remains JavaScript-only.
module.exports = {
  ...require('../package.json').build,
  extraResources: [{ from: 'hybrid/traces-index', to: 'traces-index' }],
}
