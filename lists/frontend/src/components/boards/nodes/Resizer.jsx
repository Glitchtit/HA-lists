import { NodeResizer, useStore } from 'reactflow';

// The borders and corners that resize a node; BoardView saves the new size. boards.css makes
// the area to grab equally large on the screen at every zoom.
export default function Resizer(props) {
  const style = { '--zoom': useStore((s) => s.transform[2]) };
  return <NodeResizer {...props} lineStyle={style} handleStyle={style} />;
}
