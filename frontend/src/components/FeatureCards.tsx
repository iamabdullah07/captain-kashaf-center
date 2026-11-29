import { Clock, Lock, Zap } from 'lucide-react';

export function FeatureCards() {
  const cards = [
    {
      icon: Zap,
      title: 'Instant & Fast',
      desc: 'Upload and generate in seconds with fast short-link redirects and zero sign-up required.',
    },
    {
      icon: Lock,
      title: 'Secure Links',
      desc: 'Every file is verified by content signature and receives a private, unguessable short link.',
    },
    {
      icon: Clock,
      title: 'Long-Lasting',
      desc: 'Files stay available as long as storage space remains; oldest uploads rotate out cleanly when capacity fills.',
    },
  ];

  return (
    <section className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 mt-12">
      <div className="ck-card p-5 sm:p-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-0 md:divide-x divide-[var(--ck-border)]">
          {cards.map(({ icon: Icon, title, desc }, idx) => (
            <div
              key={title}
              className={`flex items-start gap-3.5 ${
                idx === 0 ? 'md:pr-6' : idx === 1 ? 'md:px-6' : 'md:pl-6'
              }`}
            >
              <div className="w-11 h-11 rounded-xl ck-gold-tint flex items-center justify-center shrink-0">
                <Icon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-sm sm:text-base font-bold ck-text-main">
                  {title}
                </h3>
                <p className="mt-1 text-xs sm:text-[13px] ck-text-muted leading-relaxed">
                  {desc}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
