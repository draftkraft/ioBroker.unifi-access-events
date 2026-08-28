# Example scripts

These scripts run in the ioBroker JavaScript adapter and demonstrate how to use the states produced by UniFi Access Events.

## Disarm openKNX after a successful unlock

[`disarm-openknx-on-unlock.js`](disarm-openknx-on-unlock.js) listens for the rising edge of `unifi-access-events.0.events.trigger`. The adapter emits this pulse only for a successful door unlock. The script then sends `true` with `ack: false` to:

```text
openknx.0.Alarm.Schaltzustandseingabe.Unscharf_schalten
```

To use it:

1. Install and enable the ioBroker JavaScript adapter.
2. Create a new JavaScript script.
3. Copy the example into the script editor.
4. Change the instance numbers or object IDs at the top if your installation differs.
5. Save and start the script.

The script logs the door name and ID and the user name and ID before issuing the command. Test the automation while you can observe the alarm system safely.
