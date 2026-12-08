import { type CheckpointData } from "@/build/engine/block-checkpoint";

// One byte budget across tabs. Dropping an exact block also releases its checkpoint.
export class CheckpointCache<Block> {
  private readonly blocks = new Map<Block, CheckpointData>();
  bytes = 0;

  constructor(private readonly limit: number) {}

  put(block: Block, data: CheckpointData): void {
    this.blocks.set(block, data);
    this.bytes += data.byteLength;
    while (this.bytes > this.limit) this.drop(this.blocks.keys().next().value!);
  }

  get(block: Block): CheckpointData | undefined {
    const data = this.blocks.get(block);
    if (data === undefined) return;
    this.blocks.delete(block);
    this.blocks.set(block, data);
    return data;
  }

  drop(block: Block): void {
    this.bytes -= this.blocks.get(block)?.byteLength ?? 0;
    this.blocks.delete(block);
  }
}
