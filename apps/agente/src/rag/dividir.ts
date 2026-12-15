/**
 * Divide o texto em trechos de até `tamanho` caracteres, com `sobreposicao` entre um e outro.
 * Corta de preferência em fim de parágrafo, depois de linha, de frase e por último de palavra.
 */
export function dividir(texto: string, tamanho = 800, sobreposicao = 120): string[] {
  const limpo = texto.replace(/\r\n/g, '\n').trim();
  const trechos: string[] = [];
  let inicio = 0;
  while (inicio < limpo.length) {
    let fim = Math.min(inicio + tamanho, limpo.length);
    if (fim < limpo.length) {
      const janela = limpo.slice(inicio, fim);
      for (const sep of ['\n\n', '\n', '. ', ' ']) {
        const i = janela.lastIndexOf(sep);
        if (i > sobreposicao) {
          fim = inicio + i + sep.length;
          break;
        }
      }
    }
    trechos.push(limpo.slice(inicio, fim).trim());
    if (fim >= limpo.length) break;
    // Volta `sobreposicao` caracteres, mas começa numa palavra inteira.
    const espaco = limpo.indexOf(' ', fim - sobreposicao);
    inicio = espaco === -1 || espaco >= fim ? fim - sobreposicao : espaco + 1;
  }
  return trechos.filter(Boolean);
}
