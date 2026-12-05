// Shown under the title on the home screen when the server config has no message of its own.
export const TAGLINES = [
  'Nie kop prosto w dół.',
  'Diamenty są zawsze o jeden blok dalej.',
  'Weź wiadro wody. Na wszelki wypadek.',
  'Łóżko w Netherze to zły pomysł.',
  'Creepery nie przychodzą się przytulić.',
  'Nie patrz Endermanom w oczy.',
  'Pochodni nigdy za wiele.',
  'Zapisz koordynaty bazy. Serio.',
  'Każdy zamek zaczyna się od ziemianki.',
  'Redstone działa? To go nie ruszaj.',
  'Jeszcze jeden blok i idę spać.',
  'Phantomy pamiętają każdą nieprzespaną noc.',
  'Lawa ładnie świeci, ale nie pływaj w niej.',
  'W kopalni zawsze jest jeszcze jeden korytarz.',
  'Złoto dla piglinów, diamenty dla Ciebie.',
  'Koty odstraszają creepery. Weź kota.',
  'Farma pszenicy sama się nie zasieje.',
  'Najpierw zbroja, potem przygody.',
  'Kto zostawił otwarte drzwi? Zombie już wie.',
  'Dobry kilof to połowa sukcesu.'
]

export function pickTagline(random: () => number = Math.random): string {
  return TAGLINES[Math.min(TAGLINES.length - 1, Math.floor(random() * TAGLINES.length))]
}
