'use strict';
const { install, uninstall } = require('../services/claude-integration');
if (require.main === module) {
  try {
    const remove = process.argv.includes('--uninstall') || process.argv.includes('--restore');
    const result = remove ? uninstall() : install({ hooks: process.argv.includes('--hooks') });
    console.log(result.message || (remove ? 'Integração removida; preferências restauradas quando ainda pertencem ao Oráculo.' : 'Coletor instalado.') + ' Reinicie o Claude Code. Backup local: ' + result.backup);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { install, uninstall, restore: uninstall };
