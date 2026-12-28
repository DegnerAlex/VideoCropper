// Copyright 2026 Alex Degner (alex@ergofox.me)
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { Component, createRef } from "preact/compat";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "preact/compat";
import { clamp, formatTick, formatTime } from "../format";
import { MIN_RANGE, type TimeRange } from "./TimeRange";

type PointerLike = { clientX: number };

interface DragRect {
    left: number;
    width: number;
}

type DragState =
    | { kind: "seek"; rect: DragRect }
    | { kind: "playhead"; rect: DragRect; offsetPx: number }
    | { kind: "start"; rect: DragRect }
    | { kind: "end"; rect: DragRect }
    | {
          kind: "region";
          rect: DragRect;
          offset: number;
          length: number;
          startX: number;
          startTime: number;
          moved: boolean;
      };

/** Pointer travel (px) that turns a click inside the selection into a drag. */
const DRAG_THRESHOLD = 3;

const TICK_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

export interface TimelineTrackProps {
    /** Peak amplitudes of the audio track (empty = no audio). */
    waveform: number[];
    duration: number;
    currentTime: number;
    range: TimeRange;
    /** Currently keyboard-selected handle; `null` when none is selected. */
    activeHandle: "start" | "end" | null;
    onActiveHandleChange: (handle: "start" | "end" | null) => void;
    onSeek: (time: number) => void;
    onRangeChange: (range: TimeRange) => void;
}

interface Tooltip {
    time: number;
    left: number;
}

interface TimelineTrackState {
    /** The control currently under the pointer (drives the tooltips). */
    dragHandle: "start" | "end" | "region" | null;
    /** True while the playhead is being dragged (enlarged head). */
    playheadDragging: boolean;
}

/** The draggable track: ruler, selection region, handles, playhead and the
 * time tooltips shown while dragging. */
export class TimelineTrack extends Component<TimelineTrackProps, TimelineTrackState> {
    private trackRef = createRef<HTMLDivElement>();
    private waveformRef = createRef<HTMLCanvasElement>();
    private drag: DragState | null = null;
    private resizeObserver: ResizeObserver | undefined;
    /** Normalization reference cached until the waveform array changes. */
    private waveformCache: { source: number[]; reference: number } | null = null;

    state: TimelineTrackState = {
        dragHandle: null,
        playheadDragging: false,
    };

    private percentAt(time: number): number {
        const { duration } = this.props;
        return duration > 0 ? clamp((time / duration) * 100, 0, 100) : 0;
    }

    private get activeTooltips(): Tooltip[] {
        const { activeHandle, range, currentTime } = this.props;
        const { dragHandle, playheadDragging } = this.state;

        if (dragHandle === "start") {
            return [{ time: range.start, left: clamp(this.percentAt(range.start), 3, 97) }];
        }
        if (dragHandle === "end") {
            return [{ time: range.end, left: clamp(this.percentAt(range.end), 3, 97) }];
        }
        if (dragHandle === "region") {
            // Both edges of the moving selection show their time.
            return [
                { time: range.start, left: clamp(this.percentAt(range.start), 3, 97) },
                { time: range.end, left: clamp(this.percentAt(range.end), 3, 97) },
            ];
        }
        if (playheadDragging) {
            return [{ time: currentTime, left: clamp(this.percentAt(currentTime), 3, 97) }];
        }
        if (activeHandle === "start") {
            return [{ time: range.start, left: clamp(this.percentAt(range.start), 3, 97) }];
        }
        if (activeHandle === "end") {
            return [{ time: range.end, left: clamp(this.percentAt(range.end), 3, 97) }];
        }
        return [];
    }

    private get ticks(): { step: number; ticks: number[] } {
        const { duration } = this.props;
        if (duration <= 0) {
            return { step: 1, ticks: [] };
        }

        const step = TICK_STEPS.find((candidate) => duration / candidate <= 10) ?? 3600;
        const ticks: number[] = [];
        for (let time = 0; time <= duration + step / 2; time += step) {
            ticks.push(Math.round(time * 1000) / 1000);
        }

        return { step, ticks };
    }

    /** Time under a pointer, clamped to the track. */
    private timeAt(clientX: number): number {
        const { duration } = this.props;
        const rect = this.trackRef.current?.getBoundingClientRect();
        if (!rect || rect.width === 0) return 0;
        return clamp((clientX - rect.left) / rect.width, 0, 1) * duration;
    }

    private updateRange = (next: TimeRange): void => {
        this.props.onRangeChange({
            start: Math.round(next.start * 1000) / 1000,
            end: Math.round(next.end * 1000) / 1000,
        });
    };

    private handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        const { duration, range } = this.props;
        if (event.button !== 0 || duration <= 0) return;

        const target = event.target as HTMLElement;
        const handle = target.closest<HTMLElement>("[data-handle]")?.dataset.handle;
        const trackRect = this.trackRef.current?.getBoundingClientRect();
        const rect: DragRect = {
            left: trackRect?.left ?? 0,
            width: trackRect?.width ?? 1,
        };
        const time = this.timeAt(event.clientX);

        if (handle === "playhead") {
            // Preserve the grab point: the head stays attached to the pointer
            // exactly where it was grabbed.
            const headCenterX = rect.left + (rect.width * this.percentAt(this.props.currentTime)) / 100;
            this.drag = { kind: "playhead", rect, offsetPx: event.clientX - headCenterX };
            this.setState({ dragHandle: null, playheadDragging: true });
            this.props.onActiveHandleChange(null);
        } else if (handle === "start") {
            this.drag = { kind: "start", rect };
            this.setState({ dragHandle: "start" });
            this.props.onActiveHandleChange("start");
        } else if (handle === "end") {
            this.drag = { kind: "end", rect };
            this.setState({ dragHandle: "end" });
            this.props.onActiveHandleChange("end");
        } else if (target.closest("[data-region]")) {
            this.drag = {
                kind: "region",
                rect,
                offset: time - range.start,
                length: range.end - range.start,
                startX: event.clientX,
                startTime: time,
                moved: false,
            };
            this.setState({ dragHandle: "region" });
            this.props.onActiveHandleChange(null);
        } else {
            this.drag = { kind: "seek", rect };
            this.props.onActiveHandleChange(null);
            this.props.onSeek(time);
        }

        // Drag listeners live on the document: WebKitGTK does not deliver
        // pointermove to React's delegated handler while the button is held.
        document.addEventListener("pointermove", this.handlePointerMove);
        document.addEventListener("pointerup", this.finishDrag);
        document.addEventListener("pointercancel", this.finishDrag);
        event.preventDefault();
    };

    private handlePointerMove = (event: PointerLike): void => {
        const drag = this.drag;
        if (!drag) return;

        const { duration, range } = this.props;
        const time = clamp(
            (event.clientX - drag.rect.left) / Math.max(1, drag.rect.width),
            0,
            1,
        ) * duration;

        switch (drag.kind) {
            case "seek":
                this.props.onSeek(time);
                break;
            case "playhead":
                this.props.onSeek(
                    clamp(
                        (event.clientX - drag.offsetPx - drag.rect.left) /
                            Math.max(1, drag.rect.width),
                        0,
                        1,
                    ) * duration,
                );
                break;
            case "start": {
                const value = clamp(time, 0, Math.max(0, range.end - MIN_RANGE));
                this.updateRange({ start: value, end: range.end });
                break;
            }
            case "end": {
                const value = clamp(time, Math.min(duration, range.start + MIN_RANGE), duration);
                this.updateRange({ start: range.start, end: value });
                break;
            }
            case "region": {
                if (!drag.moved && Math.abs(event.clientX - drag.startX) < DRAG_THRESHOLD) {
                    return;
                }
                drag.moved = true;
                const start = clamp(time - drag.offset, 0, Math.max(0, duration - drag.length));
                this.updateRange({ start, end: start + drag.length });
                break;
            }
        }
    };

    private finishDrag = (_event: PointerLike): void => {
        document.removeEventListener("pointermove", this.handlePointerMove);
        document.removeEventListener("pointerup", this.finishDrag);
        document.removeEventListener("pointercancel", this.finishDrag);

        const drag = this.drag;
        this.drag = null;
        this.setState({ dragHandle: null, playheadDragging: false });

        // A click inside the selection (no pointer travel) seeks instead of
        // moving the selection.
        if (drag?.kind === "region" && !drag.moved) {
            this.props.onSeek(drag.startTime);
        }

    };

    private handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
        const { duration, range } = this.props;
        if (duration <= 0) return;

        // Arrows are handled globally in App (frame/second stepping); the
        // focused track only offers jumps to the selection edges.
        if (event.key === "Home") {
            event.preventDefault();
            this.props.onSeek(range.start);
        } else if (event.key === "End") {
            event.preventDefault();
            this.props.onSeek(range.end);
        }
    };

    /** Paints the audio peak envelope behind the selection region. */
    componentDidMount(): void {
        // The track appears and resizes with the window/layout: observe the
        // element instead of relying on `window.resize` alone (the very first
        // layout may report a zero width).
        this.resizeObserver = new ResizeObserver(() => this.drawWaveform());
        if (this.trackRef.current) {
            this.resizeObserver.observe(this.trackRef.current);
        }
        this.drawWaveform();
    }

    componentDidUpdate(previous: TimelineTrackProps): void {
        if (previous.waveform !== this.props.waveform) {
            this.drawWaveform();
        }
    }

    componentWillUnmount(): void {
        this.resizeObserver?.disconnect();
    }

    private drawWaveform = (): void => {
        const canvas = this.waveformRef.current;
        const track = this.trackRef.current;
        if (!canvas || !track) return;

        const width = track.clientWidth;
        const height = track.clientHeight;
        if (width < 1 || height < 1) return;

        const dpr = Math.max(1, window.devicePixelRatio || 1);
        const backingWidth = Math.round(width * dpr);
        const backingHeight = Math.round(height * dpr);
        if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
            canvas.width = backingWidth;
            canvas.height = backingHeight;
        }

        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const { waveform } = this.props;
        if (waveform.length === 0) return;

        ctx.fillStyle = "rgba(140, 210, 250, 0.9)";
        const mid = height / 2;

        // Normalize against a high percentile (one stray spike must not
        // flatten the envelope) and apply a square-root scale so quiet
        // passages stay readable — linear scaling hides them entirely.
        let reference: number;
        if (this.waveformCache?.source === waveform) {
            reference = this.waveformCache.reference;
        } else {
            const sorted = [...waveform].sort((a, b) => a - b);
            reference =
                sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.98))] || 0;
            this.waveformCache = { source: waveform, reference };
        }
        if (reference <= 0) return;
        const fullBar = height * 0.24;

        for (let x = 0; x < width; x += 2) {
            const index = Math.min(
                waveform.length - 1,
                Math.floor((x / width) * waveform.length),
            );
            const amplitude = Math.min(1, (waveform[index] ?? 0) / reference);
            const bar = Math.max(1, Math.sqrt(amplitude) * fullBar);
            ctx.fillRect(x, mid - bar, 1.4, bar * 2);
        }
    };

    render() {
        const { duration, currentTime, range, activeHandle } = this.props;
        const { step, ticks } = this.ticks;

        // A selected (not currently dragged) handle keeps its tooltip visible.
        const tooltips = this.activeTooltips;

        return (
            <div
                className="timeline-track"
                ref={this.trackRef}
                role="slider"
                tabIndex={0}
                aria-label="Video timeline"
                aria-orientation="horizontal"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration * 1000) / 1000}
                aria-valuenow={Math.round(currentTime * 1000) / 1000}
                aria-valuetext={formatTime(currentTime)}
                onPointerDown={this.handlePointerDown}
                onKeyDown={this.handleKeyDown}
            >
                <canvas className="timeline-waveform" ref={this.waveformRef} />
                <div className="timeline-ruler">
                    {ticks.map((time, index) => (
                        <span
                            key={time}
                            className={
                                "timeline-tick" +
                                (index === 0 ? " is-first" : "") +
                                (index === ticks.length - 1 ? " is-last" : "")
                            }
                            style={{ left: `${this.percentAt(time)}%` }}
                        >
                            {formatTick(time, step)}
                        </span>
                    ))}
                </div>

                <div
                    className="timeline-dim"
                    style={{
                        left: -23,
                        width: `calc(23px + ${this.percentAt(range.start)}%)`,
                    }}
                />
                <div
                    className="timeline-dim"
                    style={{ left: `${this.percentAt(range.end)}%`, right: -23 }}
                />

                <div
                    className="timeline-region"
                    data-region
                    style={{
                        left: `${this.percentAt(range.start)}%`,
                        width: `${this.percentAt(Math.max(0, range.end - range.start))}%`,
                    }}
                >
                    <span
                        className={
                            "timeline-handle is-start" +
                            (activeHandle === "start" ? " is-active" : "")
                        }
                        data-handle="start"
                    />
                    <span
                        className={
                            "timeline-handle is-end" +
                            (activeHandle === "end" ? " is-active" : "")
                        }
                        data-handle="end"
                    />
                </div>

                <div
                    className={
                        "timeline-playhead" +
                        (this.state.playheadDragging ? " is-dragging" : "")
                    }
                    style={{ left: `${this.percentAt(currentTime)}%` }}
                />

                <div
                    className={
                        "timeline-playhead-handle" +
                        (this.state.playheadDragging ? " is-dragging" : "")
                    }
                    style={{ left: `${this.percentAt(currentTime)}%` }}
                    data-handle="playhead"
                />

                {tooltips.map((tip, index) => (
                    <span
                        key={`tooltip-${index}`}
                        className="timeline-tooltip"
                        style={{ left: `${tip.left}%` }}
                    >
                        {formatTime(tip.time)}
                    </span>
                ))}
            </div>
        );
    }
}
