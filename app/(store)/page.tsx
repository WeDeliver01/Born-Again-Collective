export default function Home() {
  return (
    <main className="flex min-h-dvh flex-col">
      <header className="border-b border-line">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
          <span className="text-[15px] font-semibold tracking-[0.18em] uppercase">Born Again Collective</span>
          <span className="h-1.5 w-1.5 rounded-full bg-gold" aria-hidden />
        </div>
      </header>
      <section className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center px-6 py-32 text-center">
        <p className="text-[13px] font-medium tracking-[0.2em] text-gold-deep uppercase">Coming soon</p>
        <h1 className="mt-6 font-display text-5xl leading-[1.05] font-medium tracking-[-0.01em] sm:text-7xl">
          Made new.
          <br />
          <span className="italic">Worn with purpose.</span>
        </h1>
        <p className="mt-8 max-w-xl text-lg text-muted">
          Christian apparel, personalised baptism shirts and gift boxes, crafted with care.
        </p>
        <div className="mt-12 h-px w-24 bg-gold" aria-hidden />
      </section>
    </main>
  );
}
