// Compatibility entry: preserve the package command while retiring the weaker seed path.
// All target/backup/role checks and read-only defaults come from the coordinator.
// Remote provisioning remains a separate explicitly authorized command.
process.argv.push('--local')
await import('./provision-demo.js')
