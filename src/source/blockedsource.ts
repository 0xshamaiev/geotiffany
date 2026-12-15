import QuickLRU from 'quick-lru';
import { AbortError, safeNumber, wait } from '../binary/utils.js';
import type { Slice, SliceWithData } from '../types.js';
import { BaseSource } from './basesource.js';

function minBigInt(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

class Block {
  readonly offset: bigint;
  readonly length: number;
  readonly data: ArrayBuffer;

  constructor(offset: bigint, length: number, data: ArrayBuffer) {
    this.offset = offset;
    this.length = length;
    this.data = data;
  }

  get top(): bigint {
    return this.offset + BigInt(this.length);
  }
}

class BlockGroup implements Slice {
  readonly offset: bigint;
  readonly length: number;
  readonly blockIds: bigint[];

  constructor(offset: bigint, length: number, blockIds: bigint[]) {
    this.offset = offset;
    this.length = length;
    this.blockIds = blockIds;
  }
}

interface InFlightGroup {
  readonly blockIds: bigint[];
  readonly controller: AbortController;
  readonly promise: Promise<SliceWithData>;
  waiters: number;
}

interface InFlightBlock {
  readonly group: InFlightGroup;
  readonly promise: Promise<Block>;
}

/**
 * Configuration options for {@link BlockedSource}.
 */
export interface BlockedSourceOptions {
  /**
   * Fixed block size in bytes used to align and cache reads.
   *
   * @defaultValue `65536`
   */
  blockSize?: number;
  /**
   * Maximum number of blocks retained in the LRU cache.
   *
   * @defaultValue `100`
   */
  cacheSize?: number;
}

/**
 * Caching and request-coalescing wrapper around any {@link BaseSource}.
 *
 * @remarks
 * Translates arbitrary slice requests into fixed-size aligned blocks, merges contiguous
 * concurrent block requests into single range fetches, caches resolved blocks in an LRU cache,
 * and reference-counts `AbortSignal` waiters so cancelling one caller does not abort a shared
 * in-flight fetch still needed by another caller.
 */
export class BlockedSource extends BaseSource {
  /** Underlying uncached data source. */
  readonly source: BaseSource;
  /** Block size in bytes. */
  readonly blockSize: number;
  /** LRU cache mapping block index (`offset / blockSize`) to resolved blocks. */
  readonly blockCache: QuickLRU<bigint, Block>;

  private readonly blockSizeBig: bigint;
  private readonly inFlightBlocks = new Map<bigint, InFlightBlock>();
  private readonly pendingBlockWaiters = new Map<bigint, number>();

  constructor(
    source: BaseSource,
    { blockSize = 65536, cacheSize = 100 }: BlockedSourceOptions = {},
  ) {
    super();
    this.source = source;
    this.blockSize = blockSize;
    this.blockSizeBig = BigInt(blockSize);
    this.blockCache = new QuickLRU<bigint, Block>({ maxSize: cacheSize });
  }

  override get fileSize(): bigint | null {
    return this.source.fileSize;
  }

  private collectBlockIds(slices: readonly Slice[]): Set<bigint> {
    const blockIds = new Set<bigint>();
    const { fileSize, blockSizeBig } = this;
    for (const { offset, length } of slices) {
      let top = offset + BigInt(length);
      if (fileSize !== null) {
        top = minBigInt(top, fileSize);
      }
      const firstBlockOffset = (offset / blockSizeBig) * blockSizeBig;
      for (let current = firstBlockOffset; current < top; current += blockSizeBig) {
        blockIds.add(current / blockSizeBig);
      }
    }
    return blockIds;
  }

  private abortGroupIfUnused(group: InFlightGroup): void {
    if (group.waiters <= 0 && !group.controller.signal.aborted) {
      for (const blockId of group.blockIds) {
        if (this.inFlightBlocks.get(blockId)?.group === group) {
          this.inFlightBlocks.delete(blockId);
        }
      }
      group.controller.abort();
    }
  }

  private flushPendingBlocks(): void {
    if (this.pendingBlockWaiters.size === 0) {
      return;
    }

    const blockIdsToFetch = new Set<bigint>();
    for (const [blockId, count] of this.pendingBlockWaiters.entries()) {
      if (count > 0 && !this.blockCache.has(blockId) && !this.inFlightBlocks.has(blockId)) {
        blockIdsToFetch.add(blockId);
      }
    }
    this.pendingBlockWaiters.clear();
    if (blockIdsToFetch.size === 0) {
      return;
    }

    for (const group of this.groupBlocks(blockIdsToFetch)) {
      const controller = new AbortController();
      const groupPromise = this.source.fetchSlice(group, controller.signal);
      // Prevent unhandled rejection when all waiters abort before settlement
      groupPromise.catch(() => {});

      const inFlightGroup: InFlightGroup = {
        blockIds: group.blockIds,
        controller,
        promise: groupPromise,
        waiters: 0,
      };

      for (const blockId of group.blockIds) {
        const blockPromise = (async (): Promise<Block> => {
          try {
            const response = await groupPromise;
            const blockOffset = blockId * this.blockSizeBig;
            const start = safeNumber(blockOffset - response.offset);
            const end = Math.min(start + this.blockSize, response.data.byteLength);
            const data = response.data.slice(start, end);
            const block = new Block(blockOffset, data.byteLength, data);
            this.blockCache.set(blockId, block);
            return block;
          } finally {
            if (this.inFlightBlocks.get(blockId)?.group === inFlightGroup) {
              this.inFlightBlocks.delete(blockId);
            }
          }
        })();
        blockPromise.catch(() => {});

        this.inFlightBlocks.set(blockId, { group: inFlightGroup, promise: blockPromise });
      }
    }
  }

  private async awaitInFlightBlocks(
    awaitedBlocks: Array<[bigint, InFlightBlock]>,
    signal?: AbortSignal,
  ): Promise<Array<[bigint, PromiseSettledResult<Block>]>> {
    if (signal?.aborted) {
      throw new AbortError('Request was aborted', signal);
    }

    const distinctGroups = new Set<InFlightGroup>();
    for (const [, inFlight] of awaitedBlocks) {
      distinctGroups.add(inFlight.group);
    }
    for (const group of distinctGroups) {
      group.waiters++;
    }

    let released = false;
    const releaseWaiters = (allowAbort: boolean): void => {
      if (released) {
        return;
      }
      released = true;
      for (const group of distinctGroups) {
        group.waiters--;
        if (allowAbort) {
          this.abortGroupIfUnused(group);
        }
      }
    };

    const settledPromise = Promise.allSettled(awaitedBlocks.map(([, b]) => b.promise)).then(
      (results): Array<[bigint, PromiseSettledResult<Block>]> =>
        awaitedBlocks.map(([id], index) => [id, results[index]]),
    );

    if (!signal) {
      try {
        return await settledPromise;
      } finally {
        releaseWaiters(false);
      }
    }

    let onAbort: (() => void) | undefined;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      onAbort = () => {
        releaseWaiters(true);
        reject(new AbortError('Request was aborted', signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });

    try {
      return await Promise.race([settledPromise, abortPromise]);
    } finally {
      if (onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
      releaseWaiters(false);
    }
  }

  override async fetch(slices: readonly Slice[], signal?: AbortSignal): Promise<ArrayBuffer[]> {
    if (signal?.aborted) {
      throw new AbortError('Request was aborted', signal);
    }

    const allBlockIds = this.collectBlockIds(slices);
    const resolvedBlocks = new Map<bigint, Block>();
    const failureReasons: unknown[] = [];

    for (let attempt = 0; attempt < 2; attempt++) {
      const queuedByThisCall: bigint[] = [];

      for (const blockId of allBlockIds) {
        if (resolvedBlocks.has(blockId)) {
          continue;
        }
        const cached = this.blockCache.get(blockId);
        if (cached) {
          resolvedBlocks.set(blockId, cached);
          continue;
        }
        const inFlight = this.inFlightBlocks.get(blockId);
        if (!inFlight || inFlight.group.controller.signal.aborted) {
          this.pendingBlockWaiters.set(blockId, (this.pendingBlockWaiters.get(blockId) ?? 0) + 1);
          queuedByThisCall.push(blockId);
        }
      }

      if (queuedByThisCall.length > 0) {
        // Yield briefly so concurrent callers coalesce into contiguous block groups
        await wait();

        if (signal?.aborted) {
          for (const blockId of queuedByThisCall) {
            const count = this.pendingBlockWaiters.get(blockId);
            if (count !== undefined) {
              if (count <= 1) {
                this.pendingBlockWaiters.delete(blockId);
              } else {
                this.pendingBlockWaiters.set(blockId, count - 1);
              }
            }
          }
          throw new AbortError('Request was aborted', signal);
        }

        this.flushPendingBlocks();
      }

      const awaitedBlocks: Array<[bigint, InFlightBlock]> = [];
      let needsRetry = false;

      for (const blockId of allBlockIds) {
        if (resolvedBlocks.has(blockId)) {
          continue;
        }
        const cached = this.blockCache.get(blockId);
        if (cached) {
          resolvedBlocks.set(blockId, cached);
          continue;
        }
        const inFlight = this.inFlightBlocks.get(blockId);
        if (inFlight && !inFlight.group.controller.signal.aborted) {
          awaitedBlocks.push([blockId, inFlight]);
        } else {
          needsRetry = true;
        }
      }

      if (awaitedBlocks.length > 0) {
        const settled = await this.awaitInFlightBlocks(awaitedBlocks, signal);
        for (const [blockId, result] of settled) {
          if (result.status === 'fulfilled') {
            resolvedBlocks.set(blockId, result.value);
          } else if (
            result.reason instanceof Error &&
            result.reason.name === 'AbortError' &&
            !signal?.aborted
          ) {
            needsRetry = true;
          } else {
            failureReasons.push(result.reason);
          }
        }
      }

      if (!needsRetry || resolvedBlocks.size === allBlockIds.size) {
        break;
      }
    }

    if (signal?.aborted) {
      throw new AbortError('Request was aborted', signal);
    }

    const missingErrors: Error[] = [];
    for (const blockId of allBlockIds) {
      if (!resolvedBlocks.has(blockId)) {
        missingErrors.push(new Error(`Failed to fetch block ${blockId}`));
      }
    }

    if (missingErrors.length > 0) {
      const uniqueReasons = [...new Set(failureReasons)];
      if (uniqueReasons.length > 0) {
        const messages = uniqueReasons.map((r) =>
          r && typeof r === 'object' && 'message' in r ? String(r.message) : String(r),
        );
        throw new AggregateError(uniqueReasons, `Request failed: ${messages.join(', ')}`);
      }
      throw new AggregateError(missingErrors, 'Request failed');
    }

    return this.readSliceData(slices, resolvedBlocks);
  }

  /**
   * Groups a set of block IDs into contiguous {@link BlockGroup} byte ranges.
   *
   * @param blockIds - Unsorted set of block indices.
   * @returns Ordered array of contiguous block groups.
   */
  groupBlocks(blockIds: Set<bigint>): BlockGroup[] {
    const sortedBlockIds = Array.from(blockIds).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (sortedBlockIds.length === 0) {
      return [];
    }

    let current: bigint[] = [];
    let lastBlockId: bigint | null = null;
    const groups: BlockGroup[] = [];

    for (const blockId of sortedBlockIds) {
      if (lastBlockId === null || lastBlockId + 1n === blockId) {
        current.push(blockId);
      } else {
        groups.push(
          new BlockGroup(current[0] * this.blockSizeBig, current.length * this.blockSize, current),
        );
        current = [blockId];
      }
      lastBlockId = blockId;
    }

    groups.push(
      new BlockGroup(current[0] * this.blockSizeBig, current.length * this.blockSize, current),
    );
    return groups;
  }

  /**
   * Reassembles requested byte slices from a map of resolved fixed-size blocks.
   *
   * @param slices - Requested byte ranges.
   * @param blocks - Map of block indices to resolved block payloads.
   */
  readSliceData(slices: readonly Slice[], blocks: Map<bigint, Block>): ArrayBuffer[] {
    return slices.map((slice) => {
      let top = slice.offset + BigInt(slice.length);
      if (this.fileSize !== null) {
        top = minBigInt(this.fileSize, top);
      }
      const blockIdLow = slice.offset / this.blockSizeBig;
      const blockIdHigh = top > 0n ? (top - 1n) / this.blockSizeBig : 0n;
      const sliceData = new ArrayBuffer(slice.length);
      const sliceView = new Uint8Array(sliceData);

      for (let blockId = blockIdLow; blockId <= blockIdHigh; ++blockId) {
        const block = blocks.get(blockId);
        if (!block) {
          continue;
        }
        const delta = block.offset - slice.offset;
        const topDelta = block.top - top;
        const blockInnerOffset = delta < 0n ? safeNumber(-delta) : 0;
        const rangeInnerOffset = delta > 0n ? safeNumber(delta) : 0;
        const usedBlockLength =
          topDelta < 0n
            ? block.length - blockInnerOffset
            : safeNumber(top - block.offset) - blockInnerOffset;

        sliceView.set(
          new Uint8Array(block.data, blockInnerOffset, usedBlockLength),
          rangeInnerOffset,
        );
      }
      return sliceData;
    });
  }
}
