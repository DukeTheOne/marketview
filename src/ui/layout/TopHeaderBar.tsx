import { PriceAlertsPopover } from '../alerts/PriceAlertsPopover';
import { TopHeaderBarCore, type TopHeaderBarProps } from './TopHeaderBarCore';

export type { TopHeaderBarProps };

export function TopHeaderBar(props: TopHeaderBarProps) {
  return TopHeaderBarCore({
    ...props,
    renderAlertsPopover: (slotProps) => <PriceAlertsPopover {...slotProps} />,
  });
}
