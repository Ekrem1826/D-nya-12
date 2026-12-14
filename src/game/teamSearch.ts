import { TEAMS_DATA } from './constants';

const normalize = (s: string) => s.toLocaleLowerCase('tr-TR').normalize('NFD')
  .replace(/[\u0300-\u036f]/g,'').replace(/ı/g, 'i').trim();

export function findTeams(query: string) {
  const term = normalize(query);
  return TEAMS_DATA.filter(team => normalize(team.n).includes(term));
}
