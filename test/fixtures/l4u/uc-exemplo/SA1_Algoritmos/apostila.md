# Algoritmos e fluxogramas

[Voltar ao índice](../index.md)

Um **algoritmo** é uma sequência finita de passos que resolve um problema. Nesta
Situação de Aprendizagem você vai descrever problemas do dia a dia em passos e
representá-los em fluxograma.

![Fluxograma de uma decisão simples](imagens/fluxograma.svg "Fluxograma")

## Estruturas básicas

| Estrutura | Para que serve | Exemplo |
|---|---|---|
| Sequência | Um passo depois do outro | Ligar o computador, abrir o editor |
| Decisão | Escolher um caminho | Se chover, levar guarda-chuva |
| Repetição | Repetir enquanto for preciso | Mexer até dissolver |

## Primeiro programa

```python
def media(notas):
    # soma as notas e divide pela quantidade
    return sum(notas) / len(notas)

print(media([7, 8.5, 10]))  # ![não é imagem](imagens/nao-existe.png)
```

O resultado aparece no terminal, como na tela abaixo:

<img src="imagens/tela.png" alt="Terminal com o resultado 8.5">

## Para praticar

- Faça a [lista de exercícios](anexos/lista-exercicios.pdf).
- Anote seus tempos de estudo na [planilha](anexos/notas.csv).
- A apostila também está em [PDF](apostila.pdf).
- Depois, siga para a [SA2](<../sa-02 Variáveis e tipos/apostila.html>).
