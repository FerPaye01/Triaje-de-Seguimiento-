function getContext(overrides = {}) {
  const thresholdRaw = Number.parseInt(
    overrides.STALLED_THRESHOLD_MINUTES ?? process.env.STALLED_THRESHOLD_MINUTES ?? '20',
    10
  );

  return {
    awsRegion: overrides.awsRegion || process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-2',
    tableName: overrides.tableName || process.env.TABLE_NAME || 'triage_app',
    bedrockModelId: overrides.bedrockModelId ?? process.env.BEDROCK_MODEL_ID ?? '',
    stalledThresholdMinutes: Number.isFinite(thresholdRaw) && thresholdRaw > 0 ? thresholdRaw : 20,
    // defaultTimeZone: zona por DEFECTO cuando el usuario no tiene una preferencia resuelta.
    // NO es "la zona global": la zona efectiva se obtiene por usuario via resolveUserTimeZone.
    // Se mantiene displayTimezone como alias de solo lectura por compatibilidad transitoria.
    defaultTimeZone: overrides.defaultTimeZone || overrides.displayTimezone || process.env.DEFAULT_TIME_ZONE || process.env.DISPLAY_TIMEZONE || 'America/Bogota',
    demoUserId: overrides.demoUserId || process.env.DEMO_USER_ID || 'demo-user-001',
  };
}

module.exports = { getContext };
