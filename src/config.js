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
    displayTimezone: overrides.displayTimezone || process.env.DISPLAY_TIMEZONE || 'America/Bogota',
    demoUserId: overrides.demoUserId || process.env.DEMO_USER_ID || 'demo-user-001',
  };
}

module.exports = { getContext };
