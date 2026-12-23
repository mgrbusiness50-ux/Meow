import { state } from '../../state.ts';
import {
  attachComingSoonEvents,
  renderComingSoonView,
} from '../components/ComingSoonView.ts';

export function renderStoreView(): string {
  return renderComingSoonView({
    iconClass: 'fa-store',
    title: 'متجر Meow قريبًا 🐾',
    description:
      'بنجهّز كل مستلزمات وأكل وألعاب أليفك المفضلة بجودة عالية وتوصيل سريع.. خليك مستعد!',
    buttonId: 'store-notify-btn',
    buttonTextId: 'store-notify-text',
    isRequested: state.isStoreNotifyRequested(),
  });
}

export function attachStoreEvents(): void {
  attachComingSoonEvents('store-notify-btn', 'store-notify-text', () => {
    state.requestStoreNotify();
  });
}
