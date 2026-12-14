import QuickLRU from 'quick-lru';
import type { Slice } from '../types.js';
import { AbortError, safeNumber, wait, zip } from '../utils.js';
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

export interface BlockedSourceOptions {
  blockSize?: number;
  cacheSize?: number;
}

export class BlockedSource extends BaseSource {
  readonly source: BaseSource;
  readonly blockSize: number;
  private readonly blockSizeBig: bigint;
  readonly blockCache: QuickLRU<bigint, Block>;
  private readonly evictedBlocks: Map<bigint, Block>;
  private readonly blockRequests: Map<bigint, Promise<void>>;
  private readonly blockIdsToFetch: Set<bigint>;
  private readonly abortedBlockIds: Set<bigint>;

  constructor(
    source: BaseSource,
    { blockSize = 65536, cacheSize = 100 }: BlockedSourceOptions = {},
  ) {
    super();
    this.source = source;
    this.blockSize = blockSize;
    this.blockSizeBig = BigInt(blockSize);

    this.evictedBlocks = new Map();
    this.blockCache = new QuickLRU<bigint, Block>({
      maxSize: cacheSize,
      onEviction: (blockId, block) => {
        this.evictedBlocks.set(blockId, block);
      },
    });

    this.blockRequests = new Map();
    this.blockIdsToFetch = new Set();
    this.abortedBlockIds = new Set();
  }

  override get fileSize(): bigint | null {
    return this.source.fileSize;
  }

  override async fetch(slices: readonly Slice[], signal?: AbortSignal): Promise<ArrayBuffer[]> {
    const blockRequests: Promise<void>[] = [];
    const missingBlockIds: bigint[] = [];
    const allBlockIds: bigint[] = [];
    this.evictedBlocks.clear();

    for (const { offset, length } of slices) {
      let top = offset + BigInt(length);

      const { fileSize } = this;
      if (fileSize !== null) {
        top = minBigInt(top, fileSize);
      }

      const firstBlockOffset = (offset / this.blockSizeBig) * this.blockSizeBig;

      for (let current = firstBlockOffset; current < top; current += this.blockSizeBig) {
        const blockId = current / this.blockSizeBig;
        if (!this.blockCache.has(blockId) && !this.blockRequests.has(blockId)) {
          this.blockIdsToFetch.add(blockId);
          missingBlockIds.push(blockId);
        }
        const pending = this.blockRequests.get(blockId);
        if (pending) {
          blockRequests.push(pending);
        }
        allBlockIds.push(blockId);
      }
    }

    // allow additional block requests to accumulate
    await wait();
    this.fetchBlocks(signal);

    // Gather all of the new requests that this fetch call is contributing to `fetch`.
    const missingRequests: Promise<void>[] = [];
    for (const blockId of missingBlockIds) {
      const pending = this.blockRequests.get(blockId);
      if (pending) {
        missingRequests.push(pending);
      }
    }

    const results = [
      ...(await Promise.allSettled(blockRequests)),
      ...(await Promise.allSettled(missingRequests)),
    ];

    // Perform retries if a block was interrupted by a previous signal
    const abortedBlockRequests: Promise<void>[] = [];
    const abortedBlockIds = allBlockIds.filter(
      (id) => this.abortedBlockIds.has(id) || !this.blockCache.has(id),
    );
    for (const id of abortedBlockIds) {
      this.blockIdsToFetch.add(id);
    }

    if (abortedBlockIds.length > 0 && signal && !signal.aborted) {
      this.fetchBlocks();
      for (const blockId of abortedBlockIds) {
        const req = this.blockRequests.get(blockId);
        if (!req) {
          throw new Error(`Block ${blockId} is not in the block requests`);
        }
        abortedBlockRequests.push(req);
      }
      results.push(...(await Promise.allSettled(abortedBlockRequests)));
    }

    if (signal?.aborted) {
      throw new AbortError('Request was aborted');
    }

    const blocks = allBlockIds.map((id) => this.blockCache.get(id) ?? this.evictedBlocks.get(id));
    const failedIndices = blocks.reduce<Error[]>((acc, block, idx) => {
      if (!block) {
        acc.push(new Error(`Failed to fetch block ${allBlockIds[idx]}`));
      }
      return acc;
    }, []);
    if (failedIndices.length > 0) {
      const reasons = [
        ...new Set(
          results
            .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
            .map((r) => r.reason),
        ),
      ];
      if (reasons.length > 0) {
        const messages = reasons.map((r) =>
          r && typeof r === 'object' && 'message' in r ? String(r.message) : String(r),
        );
        throw new AggregateError(reasons, `Request failed: ${messages.join(', ')}`);
      }
      throw new AggregateError(failedIndices, 'Request failed');
    }

    const requiredBlocks = new Map<bigint, Block>(zip(allBlockIds, blocks as Block[]));

    return this.readSliceData(slices, requiredBlocks);
  }

  fetchBlocks(signal?: AbortSignal): void {
    if (this.blockIdsToFetch.size === 0) {
      return;
    }

    const groups = this.groupBlocks(this.blockIdsToFetch);
    const groupRequests = groups.map(async (group) => ({
      ...group,
      ...(await this.source.fetchSlice(group, signal)),
    }));

    for (let groupIndex = 0; groupIndex < groups.length; ++groupIndex) {
      const group = groups[groupIndex];

      for (const blockId of group.blockIds) {
        this.blockRequests.set(
          blockId,
          (async () => {
            try {
              const response = (await Promise.all(groupRequests))[groupIndex];
              const blockOffset = blockId * this.blockSizeBig;
              const o = safeNumber(blockOffset - response.offset);
              const t = Math.min(o + this.blockSize, response.data.byteLength);
              const data = response.data.slice(o, t);
              const block = new Block(blockOffset, data.byteLength, data);
              this.blockCache.set(blockId, block);
              this.abortedBlockIds.delete(blockId);
            } catch (err) {
              if (err instanceof Error && err.name === 'AbortError') {
                if (err instanceof AbortError) {
                  err.signal = signal;
                }
                this.blockCache.delete(blockId);
                this.abortedBlockIds.add(blockId);
              } else {
                throw err;
              }
            } finally {
              this.blockRequests.delete(blockId);
            }
          })(),
        );
      }
    }
    this.blockIdsToFetch.clear();
  }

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
        lastBlockId = blockId;
      } else {
        groups.push(
          new BlockGroup(current[0] * this.blockSizeBig, current.length * this.blockSize, current),
        );
        current = [blockId];
        lastBlockId = blockId;
      }
    }

    groups.push(
      new BlockGroup(current[0] * this.blockSizeBig, current.length * this.blockSize, current),
    );

    return groups;
  }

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
        let blockInnerOffset = 0;
        let rangeInnerOffset = 0;
        let usedBlockLength: number;

        if (delta < 0n) {
          blockInnerOffset = safeNumber(-delta);
        } else if (delta > 0n) {
          rangeInnerOffset = safeNumber(delta);
        }

        if (topDelta < 0n) {
          usedBlockLength = block.length - blockInnerOffset;
        } else {
          usedBlockLength = safeNumber(top - block.offset) - blockInnerOffset;
        }

        const blockView = new Uint8Array(block.data, blockInnerOffset, usedBlockLength);
        sliceView.set(blockView, rangeInnerOffset);
      }

      return sliceData;
    });
  }
}
