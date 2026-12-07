import { useMemo, useRef } from 'react'

// Erros da prova que deixam de valer (fase 4, C1; contrato C8 do G1).
//
// Desde o C1 o toast.error não some sozinho (só pelo Fechar), para o aluno ter tempo de ler.
// Mas o erro de uma ação que depois deu certo não pode ficar na tela: o aluno via "Prova
// enviada!" e, embaixo, em vermelho, "Não foi possível enviar a prova agora...", do envio que
// tinha falhado antes do reenvio que deu certo. Cada ação da prova (envio, token, início da
// tentativa) mostra o erro dela por uma chave; um erro novo da mesma ação troca o de antes e
// clear(chave) tira o erro quando a ação dá certo.
//
//   const actionErrors = useExamErrorToasts(toast)
//   actionErrors.show('submit', SUBMIT_RETRY_TEXT)    // em vez de toast.error(...)
//   actionErrors.clear('submit')                      // a prova foi entregue
//
// toast é o objeto do useToast() (o mesmo entre as renderizações); sem toast.dismiss (um
// teste que imita o useToast só com os quatro tipos) o erro só não é tirado.
export function useExamErrorToasts(toast) {
  const idsRef = useRef(new Map())
  return useMemo(() => {
    const clear = (key) => {
      const id = idsRef.current.get(key)
      idsRef.current.delete(key)
      if (id != null && typeof toast?.dismiss === 'function') toast.dismiss(id)
    }
    const show = (key, message) => {
      clear(key)
      const id = toast.error(message)
      if (id != null) idsRef.current.set(key, id)
      return id
    }
    return { show, clear }
  }, [toast])
}
