import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import type { TestProject } from 'vitest/node';

let container: StartedTestContainer | undefined;

/** Vitest globalSetup: one Redis per run (BullMQ needs noeviction). */
export async function setup(project: TestProject): Promise<void> {
  container = await new GenericContainer('redis:8')
    .withExposedPorts(6379)
    .withCommand(['redis-server', '--maxmemory-policy', 'noeviction'])
    .start();
  project.provide(
    'redisUrl',
    `redis://${container.getHost()}:${String(container.getMappedPort(6379))}`,
  );
}

export async function teardown(): Promise<void> {
  await container?.stop();
}
