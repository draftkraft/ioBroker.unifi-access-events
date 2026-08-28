/**
 * ioBroker JavaScript adapter example
 *
 * Disarm the alarm through openKNX after any successful UniFi Access unlock.
 * Copy this file into a script in the ioBroker JavaScript adapter.
 */

'use strict';

const unlockTriggerId = 'unifi-access-events.0.events.trigger';
const disarmCommandId = 'openknx.0.Alarm.Schaltzustandseingabe.Unscharf_schalten';

on({ id: unlockTriggerId, change: 'ne' }, (event) => {
  if (event.state.val !== true) return;

  const doorName = getState('unifi-access-events.0.events.lastDoorName')?.val || 'Unknown door';
  const doorId = getState('unifi-access-events.0.events.lastDoorId')?.val || 'unknown';
  const actorName = getState('unifi-access-events.0.events.actorName')?.val || 'Unknown user';
  const actorId = getState('unifi-access-events.0.events.actorId')?.val || 'unknown';

  log(`Successful unlock at "${doorName}" (${doorId}) by "${actorName}" (${actorId}); disarming through openKNX`, 'info');
  setState(disarmCommandId, true, false);
});
