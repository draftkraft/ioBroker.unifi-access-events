# ioBroker UniFi Access Events

Receives signed `access.door.unlock` webhooks from the official local UniFi Access API and creates per-door and global ioBroker event states.

## Requirements

- Node.js 18 or newer
- UniFi Access 2.2.10 or newer
- Network reachability from the UniFi console to the ioBroker host
- An Access API token with `view:webhook` and `edit:webhook`

Create the token in **UniFi Access → Settings → General → Advanced → API Token**. Do not reuse a UniFi Network API key.

## Installation and configuration

Install the generated package through ioBroker's custom adapter installer, then configure the console address, API token, and the ioBroker host/IP reachable by the console. Port 12445 is the Access API default; port 8787 is the adapter's webhook default.

The console API normally uses a self-signed certificate, so TLS verification defaults to disabled. Enable verification if you installed a trusted certificate.

## States

- `events.trigger`: pulse for any successfully unlocked door
- `events.*`: latest global event metadata and total counter
- `doors.<location-id>.trigger`: pulse for that door
- `doors.<location-id>.*`: per-door counter, timestamp, actor, method, result, and event ID
- `info.*`: connection, registration, endpoint, last event, and errors

Only successful unlocks trigger states. Duplicate webhook deliveries are ignored. API tokens, signing secrets, credential values, and raw payloads are never written to ioBroker states.
