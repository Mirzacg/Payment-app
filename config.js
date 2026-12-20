/*
 * Postavke operatera (tebe). Ovu datoteku urediš prije objave — korisnici je ne mijenjaju.
 * Ovdje NE stavljaj tajne ključeve: sve u ovoj datoteci vidi svatko tko otvori aplikaciju.
 */
window.APP_CONFIG = {
  appName: 'Novčanik',

  // Mreža za nove korisnike: 'testnet' ili 'mainnet'.
  // Preporuka: 'testnet' dok ne prođe neovisna sigurnosna revizija, zatim 'mainnet'.
  defaultNetwork: 'testnet',

  // false = prekidač za mainnet je skriven (npr. za zatvoreni pilot).
  allowMainnet: true,

  // On-ramp partner za kupnju i prodaju kripta (Ramp Network, "hosted mode").
  // hostApiKey je JAVNI ključ koji dobiješ nakon ugovora s Rampom (https://rampnetwork.com).
  ramp: {
    hostApiKey: '',
    hostAppName: 'Novčanik',
    hostLogoUrl: '',                                   // https adresa logotipa (neobavezno)
    url: 'https://app.ramp.network/',                  // produkcija
    testUrl: 'https://app.dev.ramp-network.org/'       // Rampovo testno okruženje (za testnet način)
  },

  // Pravne stranice i podrška (prikazuju se u Postavkama).
  legal: {
    privacyUrl: 'privatnost.html',
    termsUrl: 'uvjeti.html',
    supportEmail: ''                                   // npr. podrska@tvojadomena.hr
  }
};
