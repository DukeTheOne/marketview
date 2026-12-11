import { PriceAlertLinesLayer } from './PriceAlertLinesLayer';
import {
  OverlayCanvasCore,
  applyDraggedAnchorUpdate,
  type OverlayCanvasProps,
} from './OverlayCanvasCore';
import './plugins/TradeMarkerPlugin';
import './plugins/FibonacciPlugin';

export { applyDraggedAnchorUpdate, type OverlayCanvasProps };

export function OverlayCanvas(props: OverlayCanvasProps) {
  return OverlayCanvasCore({
    ...props,
    renderAlertsLayer: (slotProps) => <PriceAlertLinesLayer {...slotProps} />,
  });
}
