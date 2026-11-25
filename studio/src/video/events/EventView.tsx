// Dispatches a visual event to its renderer.
import React from 'react';
import type { LessonEvent } from '../../shared/types';
import type { EventProps } from './common';
import { Diagram } from './Diagram';
import { Equation } from './Equation';
import { Graph } from './Graph';
import { ImageView } from './Image';
import { Arrow, Circle, Freehand, Highlight, Line, Rectangle, Underline } from './Shapes';
import { Text } from './Text';
import { Write } from './Write';

export const EventView: React.FC<EventProps<LessonEvent>> = (props) => {
  const { ev } = props;
  switch (ev.type) {
    case 'write':
      return <Write {...props} ev={ev} />;
    case 'text':
      return <Text {...props} ev={ev} />;
    case 'equation':
      return <Equation {...props} ev={ev} />;
    case 'highlight':
      return <Highlight {...props} ev={ev} />;
    case 'underline':
      return <Underline {...props} ev={ev} />;
    case 'circle':
      return <Circle {...props} ev={ev} />;
    case 'arrow':
      return <Arrow {...props} ev={ev} />;
    case 'line':
      return <Line {...props} ev={ev} />;
    case 'rectangle':
      return <Rectangle {...props} ev={ev} />;
    case 'freehand':
      return <Freehand {...props} ev={ev} />;
    case 'image':
      return <ImageView {...props} ev={ev} />;
    case 'graph':
      return <Graph {...props} ev={ev} />;
    case 'diagram':
      return <Diagram {...props} ev={ev} />;
    default:
      return null;
  }
};
