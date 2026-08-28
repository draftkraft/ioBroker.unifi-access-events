# ioBroker UniFi Access Events

Receives signed `access.door.unlock` webhooks from the [official local UniFi Access API](https://assets.identity.ui.com/unifi-access/api_reference.pdf) and creates per-door and global ioBroker event states.

The adapter's primary purpose is to trigger ioBroker workflows and automations after a door has been unlocked successfully. Automations can subscribe to the global `events.trigger` state for every door or to a specific `doors.<location-id>.trigger` state, then perform actions such as switching on lights, disarming an alarm, sending notifications, or recording the event elsewhere. Denied access attempts do not fire these triggers.

## Requirements

- Node.js 18 or newer
- UniFi Access 2.2.10 or newer
- Network reachability from the UniFi console to the ioBroker host
- A dedicated UniFi Access API token with the permissions listed below

## UniFi Access API token permissions

Create the token in **UniFi Access → Settings → General → Advanced → API Token → Create New** and enable these permission scopes. See Ubiquiti's [official API introduction](https://help.ui.com/hc/en-us/articles/30076656117655-Getting-Started-with-the-Official-UniFi-API) and [Access API reference](https://assets.identity.ui.com/unifi-access/api_reference.pdf) for the corresponding setup and endpoint documentation.

- `view:webhook` — lets the adapter find and reuse its existing webhook registration
- `edit:webhook` — lets the adapter create or update the `access.door.unlock` webhook registration

No user, credential, door-control, or remote-unlock permissions are required. Give the token a validity period that covers the intended adapter operation; an expired or deleted token prevents webhook registration and reconnection.

This must be a **UniFi Access API token**. A UniFi Network API key, Site Manager API key, username/password, or cookie cannot be used in its place. Store the token only in the adapter's protected **Access API token** configuration field.

## Installation

In ioBroker Admin, enable expert mode and select **Adapters → Install adapter from URL → From GitHub**. Enter:

```text
https://github.com/draftkraft/ioBroker.unifi-access-events.git
```

Alternatively, use the [ioBroker CLI URL installation](https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/config/cli.md):

```bash
iobroker url draftkraft/ioBroker.unifi-access-events unifi-access-events
```

Create an adapter instance manually after installation if ioBroker does not create one automatically.

## Configuration reference

| Setting | Default | Required | Description |
| --- | --- | --- | --- |
| **UniFi console hostname or IP** | `192.168.0.1` | Yes | Hostname or LAN IP of the UniFi Console running the Access application. Enter only the host, for example `192.168.1.1` or `unifi.local`; do not include `https://`, a port, or a path. The ioBroker host must be able to reach it. |
| **Access API port** | `12445` | Yes | HTTPS port of the local UniFi Access Open API. `12445` is the official default. Change it only if the Access API is exposed on a different port. |
| **Access API token** | Empty | Yes | Dedicated UniFi Access token with `view:webhook` and `edit:webhook`. It is encrypted and protected by ioBroker. Do not enter a UniFi Network or Site Manager API key. |
| **Verify console TLS certificate** | Off | No | Validates the certificate presented by the Access API. Leave this off for the default self-signed UniFi certificate. Turn it on only when the console presents a certificate trusted by the ioBroker host; otherwise API registration fails with a certificate error. HTTPS is still used when this option is off. |
| **Webhook listen address** | `0.0.0.0` | Yes | Local interface on which ioBroker accepts incoming webhook requests. `0.0.0.0` means all IPv4 interfaces and is recommended for normal LAN installations. Use a specific local address only to restrict the listener. This is a bind address, not the address of the UniFi Console. |
| **Webhook listen port** | `8787` | Yes | Local TCP port used by the adapter's HTTP webhook server. It must be free on the ioBroker host and reachable from the UniFi Console through any host or VLAN firewall. Each adapter instance needs a different port. |
| **ioBroker LAN hostname or IP advertised to UniFi** | Empty | No | Manual override for the callback host. Leave empty to detect the local interface used to reach the configured UniFi Console. If set, enter only a hostname or IP—no protocol, port, or path. Override detection for Docker, NAT, reverse proxies, VPNs, or unusual routing. |
| **Resolved webhook callback URL** | Computed | Read-only | Exact URL registered with UniFi, such as `http://192.168.1.50:8787/unifi-access/0`. It appears after the adapter starts and is also available in `info.webhookEndpoint`. Verify that the UniFi Console can reach this address. If it is wrong, set the advertised host override. |
| **Trigger pulse duration (ms)** | `1000` | Yes | How long `events.trigger` and the matching per-door `trigger` state remain `true` after a successful unlock. Valid range: 100–60,000 ms. Scripts should normally react to the rising edge. |

### Network flow

The adapter makes an outbound HTTPS connection from ioBroker to `https://<console-host>:<api-port>` to manage its webhook registration. UniFi then makes an inbound HTTP connection to the **Resolved webhook callback URL** for each event. Both directions must be permitted by local firewalls and VLAN rules.

The listener accepts only the instance-specific path and verifies UniFi's timestamped HMAC-SHA256 `Signature` header before processing an event. The signing secret is provided automatically by UniFi and is never exposed in adapter configuration or states.

### Verifying the configuration

After saving and starting the instance, check:

- **Resolved webhook callback URL** in the configuration page: the host must be reachable from the UniFi Console.
- `info.connection`: `true` means the Access API connection and registration succeeded.
- `info.webhookRegistered`: `true` means the `access.door.unlock` subscription exists.
- `info.lastError`: contains certificate, authentication, listener, or registration failures.
- `info.webhookEndpoint`: contains the same callback URL shown in the configuration page.

The adapter retries a failed registration with backoff. Correct the configuration and restart the instance if the resolved URL, token permissions, certificate setting, or network routing is wrong.

## States

- `events.trigger`: pulse for any successfully unlocked door
- `events.*`: latest global event metadata and total counter
- `doors.<location-id>.trigger`: pulse for that door
- `doors.<location-id>.*`: per-door counter, timestamp, actor, method, result, and event ID
- `info.*`: connection, registration, endpoint, last event, and errors

Only successful unlocks trigger states. Duplicate webhook deliveries are ignored. API tokens, signing secrets, credential values, and raw payloads are never written to ioBroker states.

## Example automations

Ready-to-copy scripts for the ioBroker JavaScript adapter are available in the [`examples`](examples) directory. The [openKNX disarm example](examples/disarm-openknx-on-unlock.js) shows how to set an alarm-disarm command state after a successful door unlock.
