export type DrivingTripSelection = { activity_id: string; selection_revision: number; active: boolean };

export function readDrivingTrip(value: any, workdayId: string): DrivingTripSelection | null {
  if (value?.workday_id !== workdayId) throw Error();
  const trip = value.trip;
  if (trip === null) return null;
  if (typeof trip?.activity_id !== 'string' || typeof trip.active !== 'boolean'
      || !Number.isSafeInteger(trip.selection_revision) || trip.selection_revision < 1) throw Error();
  return trip;
}

export async function selectDrivingTrip(
  workdayId: string, activityId: string, revision: number,
  mutation: (path: string, body: object) => Promise<unknown>,
) {
  const trip = readDrivingTrip(await mutation('/workdays/' + workdayId + '/driving-trip', {
    activity_id: activityId, selection_revision: revision,
  }), workdayId);
  if (!trip?.active || trip.activity_id !== activityId) throw Error();
  return trip;
}

export type DrivingResume = { workday_id: string | null; revision: number };

export function readDrivingResume(value: unknown): DrivingResume {
  const result = value as Partial<DrivingResume> | null;
  if (!result || !Number.isSafeInteger(result.revision) || result.revision! < 0
    || (result.workday_id !== null && (typeof result.workday_id !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.workday_id)))) throw Error();
  return result as DrivingResume;
}
