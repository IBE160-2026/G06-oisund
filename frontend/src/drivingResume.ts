export type DrivingResume = { workday_id: string | null; revision: number };

export function readDrivingResume(value: unknown): DrivingResume {
  const result = value as Partial<DrivingResume> | null;
  if (!result || !Number.isSafeInteger(result.revision) || result.revision! < 0
    || (result.workday_id !== null && (typeof result.workday_id !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.workday_id)))) throw Error();
  return result as DrivingResume;
}
