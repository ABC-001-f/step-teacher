// Remotion root: "Lesson" (the video) and "Thumbnail" (a still) compositions.
import React from 'react';
import { type CalculateMetadataFunction, Composition } from 'remotion';
import type { LessonProps, Script } from '../shared/types';
import { retimeScript, totalFrames } from '../shared/timing';
import { Lesson } from './Lesson';
import { normalizeScript } from './normalize';
import sample from './sample-script.json';
import { Thumbnail } from './Thumbnail';

type Props = LessonProps & Record<string, unknown>;

export const DEMO_SCRIPT = sample as unknown as Script;

export const defaultLessonProps: Props = {
  script: DEMO_SCRIPT,
  assetBase: 'http://127.0.0.1:8765/files/demo/',
  apiBase: 'http://127.0.0.1:8765',
  output: { width: 1920, height: 1080, fps: 30 },
  thumbnail: null,
};

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Output size/fps + duration of a lesson (shared by both compositions and the editor). */
export function lessonMetadata(props: LessonProps): { width: number; height: number; fps: number; durationInFrames: number } {
  const script = retimeScript(normalizeScript(props.script));
  const fps = props.output?.fps || script.canvas?.fps || 30;
  const width = even(props.output?.width || script.canvas?.width || 1920);
  const height = even(props.output?.height || script.canvas?.height || 1080);
  return { width, height, fps, durationInFrames: totalFrames(script, fps) };
}

const calcLesson: CalculateMetadataFunction<Props> = ({ props }) => lessonMetadata(props);

const calcThumbnail: CalculateMetadataFunction<Props> = ({ props }) => {
  const m = lessonMetadata(props);
  return { width: m.width, height: m.height, fps: m.fps, durationInFrames: 1 };
};

const LessonComp = Lesson as unknown as React.FC<Props>;
const ThumbnailComp = Thumbnail as unknown as React.FC<Props>;

export const Root: React.FC = () => (
  <>
    <Composition
      id="Lesson"
      component={LessonComp}
      defaultProps={defaultLessonProps}
      calculateMetadata={calcLesson}
      width={1920}
      height={1080}
      fps={30}
      durationInFrames={300}
    />
    <Composition
      id="Thumbnail"
      component={ThumbnailComp}
      defaultProps={{ ...defaultLessonProps, output: { width: 1280, height: 720, fps: 30 } }}
      calculateMetadata={calcThumbnail}
      width={1280}
      height={720}
      fps={30}
      durationInFrames={1}
    />
  </>
);
