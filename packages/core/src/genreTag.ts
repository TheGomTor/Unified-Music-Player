/**
 * Genre text as music files hold it, made readable. Old ID3v1/ID3v2.3 tags store a genre as a number ("17", "(17)")
 * or a number followed by text ("(17)Rock"); this turns the number into its name and keeps any text as it is.
 */
const ID3V1 = [
  'Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal', 'New Age', 'Oldies',
  'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska', 'Death Metal', 'Pranks',
  'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion', 'Trance', 'Classical', 'Instrumental',
  'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise', 'Alternative Rock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative',
  'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave', 'Techno-Industrial', 'Electronic', 'Pop-Folk',
  'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle',
  'Native American', 'Cabaret', 'New Wave', 'Psychedelic', 'Rave', 'Showtunes', 'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk',
  'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock',
];

export function cleanGenreTag(raw: string | null | undefined): string | null {
  let s = (raw ?? '').replace(/\u0000/g, ' ').trim();
  if (!s) return null;
  // "(17)Rock" → "Rock"; "(17)" or "17" → the ID3v1 name; "(RX)"/"(CR)" are remix/cover marks, not genres.
  const lead = /^\((\d{1,3}|RX|CR)\)\s*/i.exec(s);
  if (lead) {
    const rest = s.slice(lead[0].length).trim();
    if (rest) return rest;
    s = lead[1];
  }
  if (/^\d{1,3}$/.test(s)) return ID3V1[Number(s)] ?? null;
  if (/^(RX|CR)$/i.test(s) || /^<?unknown>?$/i.test(s)) return null;
  return s;
}
