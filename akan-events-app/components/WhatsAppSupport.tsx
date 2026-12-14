import styles from './WhatsAppSupport.module.css';

const supportMessage = 'Hi AKAN, I have an enquiry about an event or booking.';
const supportUrl = `https://wa.me/917702620022?text=${encodeURIComponent(supportMessage)}`;

export default function WhatsAppSupport() {
  return (
    <a
      className={styles.button}
      href={supportUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat with AKAN on WhatsApp at +91 77026 20022 (opens in a new tab)"
      title="WhatsApp support · +91 77026 20022"
    >
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M20.5 11.7a8.5 8.5 0 0 1-12.6 7.5L3 20.5l1.3-4.8a8.5 8.5 0 1 1 16.2-4Z"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="m8.2 7.4.6-.2c.3-.1.5 0 .6.3l.9 2c.1.2.1.5-.1.7l-.6.7c.7 1.3 1.7 2.3 3.1 2.9l.7-.9c.2-.2.4-.3.7-.1l1.9.9c.3.1.4.3.3.6l-.2.8c-.2.7-.9 1.2-1.7 1.2-3.5-.1-7.2-3.7-7.3-7.1 0-.8.4-1.5 1.1-1.8Z"
          fill="currentColor"
        />
      </svg>
      <span className={styles.label}>WhatsApp support</span>
    </a>
  );
}
