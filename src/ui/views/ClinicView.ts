import { state } from '../../state.ts';
import {
  attachComingSoonEvents,
  renderComingSoonView,
} from '../components/ComingSoonView.ts';

export function renderClinicView(): string {
  return renderComingSoonView({
    iconClass: 'fa-house-medical',
    title: 'العيادات البيطرية قريبًا 🐾',
    description:
      'بنجهّزلك دلوقتي أفضل الدكاترة والعيادات البيطرية المعتمدة عشان تطمن على صحة أليفك في أقرب وقت.',
    buttonId: 'clinic-notify-btn',
    buttonTextId: 'clinic-notify-text',
    isRequested: state.isClinicNotifyRequested(),
  });
}

export function attachClinicEvents(): void {
  attachComingSoonEvents('clinic-notify-btn', 'clinic-notify-text', () => {
    state.requestClinicNotify();
  });
}
