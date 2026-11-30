// Legacy package entry now delegates to the coordinated isolated acceptance harness.
// No hardcoded working browser password; role entry is local disposable-fixture only.
// Listener is 127.0.0.1:3002; see docs/TESTING.md. No .env or external provider calls.
import './final-browser-acceptance.mjs'
