import type { DatasetParams, ParamValues, ToolParameterSchema, ToolSchema } from '@/types';

const cloneValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [key, cloneValue(nestedValue)])
    );
  }
  return value;
};

const isEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => isEqual(value, right[index]));
  }
  if (
    left === null ||
    right === null ||
    typeof left !== 'object' ||
    typeof right !== 'object'
  ) {
    return false;
  }

  const leftEntries = Object.entries(left);
  const rightRecord = right as Record<string, unknown>;
  return leftEntries.length === Object.keys(rightRecord).length &&
    leftEntries.every(([key, value]) =>
      Object.prototype.hasOwnProperty.call(rightRecord, key) &&
      isEqual(value, rightRecord[key])
    );
};

export const areParamValuesEqual = (left: unknown, right: unknown): boolean =>
    isEqual(left, right);

/** Compute schema defaults and the public overrides for the selected profile. */
export function getDefaults(schema: ToolSchema, profile?: string): ParamValues {
  const values: ParamValues = {};
  for (const [key, parameter] of Object.entries(schema.parameters)) {
    if (parameter.default !== undefined) values[key] = cloneValue(parameter.default);
  }

  const defaultProfile = typeof values.profile === 'string' ? values.profile : undefined;
  const selectedProfile = profile ?? defaultProfile;
  const overrides = selectedProfile ? schema.profiles?.[selectedProfile]?.overrides : undefined;
  if (overrides) {
    Object.entries(overrides).forEach(([key, value]) => {
      values[key] = cloneValue(value);
    });
  }
  if (selectedProfile && Object.prototype.hasOwnProperty.call(schema.parameters, 'profile')) {
    values.profile = selectedProfile;
  }

  return values;
}

/** Resolve a dataset's full values without persisting defaults into its tweaks. */
export function getEffectiveParams(
  schema: ToolSchema | undefined,
  datasetParams: DatasetParams,
  datasetId: string,
): ParamValues {
  const tweaks = datasetParams[datasetId] ?? {};
  if (!schema) return { ...tweaks };
  const profile = typeof tweaks.profile === 'string' ? tweaks.profile : undefined;
  return { ...getDefaults(schema, profile), ...tweaks };
}

/** Apply an edit independently to each target dataset, keeping only non-default tweaks. */
export function applyEdit(
  schema: ToolSchema,
  datasetParams: DatasetParams,
  targetIds: string[],
  key: string,
  value: unknown,
): DatasetParams {
  const next = { ...datasetParams };

  for (const datasetId of targetIds) {
    if (key === 'profile') {
      const baseProfile = getDefaults(schema).profile;
      next[datasetId] = isEqual(value, baseProfile) ? {} : { profile: value };
      continue;
    }

    const effective = getEffectiveParams(schema, datasetParams, datasetId);
    const profile = typeof effective.profile === 'string' ? effective.profile : undefined;
    const defaults = getDefaults(schema, profile);
    const tweaks = { ...(datasetParams[datasetId] ?? {}) };
    if (isEqual(value, defaults[key])) {
      delete tweaks[key];
    } else {
      tweaks[key] = cloneValue(value);
    }
    next[datasetId] = tweaks;
  }

  return next;
}

export function validateExperimentParams(
  schema: ToolSchema,
  datasetIds: string[],
  datasetParams: DatasetParams,
  getName: (datasetId: string) => string,
): { valid: boolean; errors: string[] } {
  const errors = datasetIds.flatMap((datasetId) => {
    const result = validateParameterValues(
      schema,
      getEffectiveParams(schema, datasetParams, datasetId),
    );
    return result.valid ? [] : result.errors.map((error) => `${getName(datasetId)}: ${error}`);
  });
  return { valid: errors.length === 0, errors };
}

/** Serialize only the per-dataset changes; the backend resolves schema defaults. */
export function getSubmitParams(
  schema: ToolSchema | undefined,
  datasetParams: DatasetParams,
  datasetId: string,
): ParamValues {
  const tweaks = datasetParams[datasetId] ?? {};
  if (!schema) return { ...tweaks };

  const effective = getEffectiveParams(schema, datasetParams, datasetId);
  const baseDefaults = getDefaults(schema);
  const profile = typeof effective.profile === 'string' ? effective.profile : undefined;
  const profileDefaults = getDefaults(schema, profile);
  return Object.fromEntries(
    Object.entries(effective).filter(([key, value]) => {
      const defaults = key === 'profile' ? baseDefaults : profileDefaults;
      return !isEqual(value, defaults[key]);
    })
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function validateParameterValues(schema: ToolSchema, values: ParamValues): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  Object.entries(schema.parameters).forEach(([key, parameter]) => {
    const value = values[key];
    if (value === undefined || value === null) {
      errors.push(`Parameter "${parameter.label}" is required`);
      return;
    }

    validateParameterValue(parameter, value, errors);
  });

  return { valid: errors.length === 0, errors };
}

function validateParameterValue(
  parameter: ToolParameterSchema,
  value: unknown,
  errors: string[],
): void {
  const label = parameter.label;

  if (parameter.type === 'int' || parameter.type === 'float') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push(`Parameter "${label}" must be a valid number`);
      return;
    }
    if (parameter.type === 'int' && !Number.isInteger(value)) {
      errors.push(`Parameter "${label}" must be a whole number`);
    }
    if (parameter.min !== undefined && value < parameter.min) {
      errors.push(`Parameter "${label}" must be at least ${parameter.min}`);
    }
    if (parameter.max !== undefined && value > parameter.max) {
      errors.push(`Parameter "${label}" must be at most ${parameter.max}`);
    }
    return;
  }

  if (parameter.type === 'enum') {
    if (typeof value !== 'string' || !parameter.options?.includes(value)) {
      errors.push(`Parameter "${label}" must be one of: ${parameter.options?.join(', ')}`);
    }
    return;
  }

  if (parameter.type === 'bool') {
    if (typeof value !== 'boolean') errors.push(`Parameter "${label}" must be a boolean`);
    return;
  }

  if (parameter.type === 'int_list' || parameter.type === 'float_list') {
    if (!Array.isArray(value) || value.length === 0) {
      errors.push(`Parameter "${label}" must contain at least one value`);
      return;
    }
    if (!isNumberList(value, parameter.type === 'int_list')) {
      errors.push(`Parameter "${label}" must contain only ${parameter.type === 'int_list' ? 'integers' : 'numbers'}`);
      return;
    }
    const min = parameter.min;
    const max = parameter.max;
    if (min !== undefined && value.some((item) => item < min)) {
      errors.push(`Parameter "${label}" must be at least ${parameter.min}`);
    }
    if (max !== undefined && value.some((item) => item > max)) {
      errors.push(`Parameter "${label}" must be at most ${parameter.max}`);
    }
    return;
  }

  if (parameter.type === 'float_range') {
    if (!isRecord(value)) {
      errors.push(`Parameter "${label}" must be a range with min, max, and step`);
      return;
    }
    const { min, max, step } = value;
    if (min == null || max == null || step == null) {
      errors.push(`Parameter "${label}" must have min, max, and step values`);
      return;
    }
    if (
      typeof min !== 'number' || typeof max !== 'number' || typeof step !== 'number' ||
      !Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(step)
    ) {
      errors.push(`Parameter "${label}" min, max, and step must be finite numbers`);
    } else if (min >= max) {
      errors.push(`Parameter "${label}": min must be less than max`);
    } else if (step <= 0) {
      errors.push(`Parameter "${label}": step must be greater than 0`);
    }
  }

  function isNumberList(value: unknown[], requireIntegers: boolean): value is number[] {
    return value.every((item: unknown) =>
      typeof item === 'number' &&
      Number.isFinite(item) &&
      (!requireIntegers || Number.isInteger(item))
    );
  }
}
