// Portuguese words that are guessed early and SecurePass itself. Written by category (districts, cities,
// provinces, football clubs, common expressions), not from failing examples, so they rank first.
export const terms = [
  'securepass',
  // districts, their capitals and the autonomous regions
  'aveiro','beja','braga','braganca','castelo branco','coimbra','evora','faro','guarda','leiria','lisboa','portalegre','porto','santarem','setubal','viana do castelo','vila real','viseu','acores','madeira','funchal','ponta delgada','angra do heroismo',
  // other large cities
  'gaia','amadora','almada','odivelas','matosinhos','gondomar','guimaraes','sintra','cascais','loures','maia','barreiro','seixal','oeiras','famalicao','barcelos','portimao','albufeira','loule','figueira','covilha','tomar','torres vedras','povoa de varzim','vila do conde',
  // provinces
  'minho','douro','beira','ribatejo','alentejo','algarve','estremadura',
  // professional football clubs
  'benfica','sporting','fc porto','futebol clube do porto','vitoria','boavista','belenenses','academica','maritimo','nacional','farense','rio ave','estoril','gil vicente','moreirense','arouca','casa pia','santa clara','estrela da amadora','famalicao','leixoes','varzim','pacos de ferreira','penafiel','portimonense','chaves','tondela','feirense','sporting de braga','sporting clube de portugal','sport lisboa e benfica',
  // country and common phrases
  'portugal','portugues','amo-te','saudade','saudades','fatima','liberdade','obrigado','benfiquista','sportinguista','portista','campeao','campeoes'
].flatMap(term => term.includes(' ') ? [term, term.replaceAll(' ', '')] : [term]);
