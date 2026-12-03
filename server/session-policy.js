function positiveMilliseconds(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const sessionMaxAgeMs = positiveMilliseconds(process.env.SESSION_MAX_AGE_MS, 14 * 24 * 60 * 60 * 1000);
const doctorIdleTimeoutMs = positiveMilliseconds(process.env.DOCTOR_IDLE_TIMEOUT_MS, 60 * 60 * 1000);

module.exports = { sessionMaxAgeMs, doctorIdleTimeoutMs };
