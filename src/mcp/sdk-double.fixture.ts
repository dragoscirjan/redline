import { vi } from 'vitest';

/** SDK boundary only. No Redline collaborator or transport is replaced. */
export const sdkBoundary = {
  instances: new Set<SdkClientDouble>(),
  connect: vi.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
  request: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  close: vi.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
  reset(): void {
    this.instances.clear();
    this.connect.mockReset().mockResolvedValue(undefined);
    this.request.mockReset().mockRejectedValue(new Error('No SDK response configured'));
    this.close.mockReset().mockResolvedValue(undefined);
  },
};
export class SdkClientDouble {
  onerror?: (error: Error) => void;
  onclose?: () => void;
  constructor() {
    sdkBoundary.instances.add(this);
  }
  connect(...args: unknown[]): Promise<void> {
    return sdkBoundary.connect.apply(this, args);
  }
  request(...args: unknown[]): Promise<unknown> {
    return sdkBoundary.request.apply(this, args);
  }
  close(): Promise<void> {
    return sdkBoundary.close.apply(this, []);
  }
}
