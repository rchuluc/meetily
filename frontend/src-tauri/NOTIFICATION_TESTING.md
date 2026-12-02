# Test notifications on macOS

Launch the Tauri app with [development setup](../../docs/BUILDING.md), then invoke these registered commands from its frontend:

```ts
import { invoke } from '@tauri-apps/api/core';

await invoke('test_notification_with_auto_consent');
```

The test command initializes the manager if needed, sets the app's notification consent, requests OS permission, and attempts a test notification. An OS denial or Do Not Disturb may still prevent delivery. Check macOS notification settings and the app's debug logs before diagnosing the native command.

For manual checks, `initialize_notification_manager_manual`, `show_test_notification`, `get_system_dnd_status`, and `get_notification_stats` are registered in [`src/lib.rs`](src/lib.rs). Do not interpret a successful command call as proof that the OS displayed a banner.
