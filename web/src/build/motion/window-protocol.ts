import { type DrawingPacket } from "@/build/trajectory/drawing-frames";
import { type Frame } from "@/core/model/frames";

// A window belongs to the generation of the installed run. New requests supersede old centers.
export interface WindowRequest {
  kind: "window-request";
  run: number;
  center: number;
}

export interface WindowReply extends DrawingPacket {
  kind: "window-reply";
  native?: Frame[];
  run: number;
  center: number;
}

export interface WindowError {
  kind: "window-error";
  run: number;
  center: number;
  message: string;
}
