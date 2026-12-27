export async function executeMock(actionId, params) {
  // MOCK ONLY - no shell, no subprocess, no sudo, no system commands.
  return {
    executed: false,
    mock: true,
    actionId,
    params,
    status: "SIMULATED_OK",
    message: `Mock execution only for ${actionId}. No system change performed.`,
  };
}
