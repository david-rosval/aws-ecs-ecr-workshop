// Lee los metadatos de la tarea desde el "Task Metadata Endpoint v4" de ECS.
// ECS inyecta ECS_CONTAINER_METADATA_URI_V4 en cada contenedor (Fargate y EC2).
// Fuera de ECS (docker run local) la variable no existe y devolvemos valores "local".
// Docs: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-metadata-endpoint-v4.html

const LOCAL = Object.freeze({
  taskArn: null,
  taskId: 'local',
  cluster: 'local',
  family: 'local',
  revision: null,
  launchType: 'LOCAL',
  availabilityZone: 'local',
});

let cached;

export async function getTaskMetadata(env = process.env) {
  if (cached) return cached;

  const baseUri = env.ECS_CONTAINER_METADATA_URI_V4;
  if (!baseUri) return LOCAL;

  try {
    const res = await fetch(`${baseUri}/task`, { signal: AbortSignal.timeout(1000) });
    if (!res.ok) throw new Error(`metadata HTTP ${res.status}`);
    const task = await res.json();
    cached = {
      taskArn: task.TaskARN,
      taskId: task.TaskARN?.split('/').pop() ?? 'unknown',
      cluster: task.Cluster?.split('/').pop() ?? 'unknown',
      family: task.Family,
      revision: task.Revision,
      launchType: task.LaunchType ?? 'EC2',
      availabilityZone: task.AvailabilityZone ?? 'unknown',
    };
    return cached;
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', msg: 'no se pudo leer el metadata endpoint', error: err.message }));
    return LOCAL;
  }
}

// Solo para tests.
export function resetMetadataCache() {
  cached = undefined;
}
