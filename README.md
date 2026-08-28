# ioBroker UniFi Access Events

Receives signed `access.door.unlock` webhooks from the official local UniFi Access API and creates per-door and global ioBroker event states.

## Requirements

- Node.js 18 or newer
- UniFi Access 2.2.10 or newer
- Network reachability from the UniFi console to the ioBroker host
- A dedicated UniFi Access API token with the permissions listed below

## UniFi Access API token permissions

Create the token in **UniFi Access → Settings → General → Advanced → API Token → Create New** and enable these permission scopes:

- `view:webhook` — lets the adapter find and reuse its existing webhook registration
- `edit:webhook` — lets the adapter create or update the `access.door.unlock` webhook registration

No user, credential, door-control, or remote-unlock permissions are required. Give the token a validity period that covers the intended adapter operation; an expired or deleted token prevents webhook registration and reconnection.

This must be a **UniFi Access API token**. A UniFi Network API key, Site Manager API key, username/password, or cookie cannot be used in its place. Store the token only in the adapter's protected **Access API token** configuration field.

## Installation and configuration

Install the generated package through ioBroker's custom adapter installer, then configure the console address and API token. Port 12445 is the Access API default; port 8787 is the adapter's webhook default.

The advertised ioBroker host is optional. When it is empty, the adapter automatically detects the local LAN interface used to reach the configured UniFi console. The resolved callback URL is shown directly in the configuration page and in `info.webhookEndpoint` after the adapter starts. Verify that this URL is reachable from the UniFi console. Set an advertised hostname/IP manually only for Docker, NAT, reverse-proxy, or unusual routing setups where the detected address is not reachable from UniFi.

The console API normally uses a self-signed certificate, so TLS verification defaults to disabled. Enable verification if you installed a trusted certificate.

## States

- `events.trigger`: pulse for any successfully unlocked door
- `events.*`: latest global event metadata and total counter
- `doors.<location-id>.trigger`: pulse for that door
- `doors.<location-id>.*`: per-door counter, timestamp, actor, method, result, and event ID
- `info.*`: connection, registration, endpoint, last event, and errors

Only successful unlocks trigger states. Duplicate webhook deliveries are ignored. API tokens, signing secrets, credential values, and raw payloads are never written to ioBroker states.
