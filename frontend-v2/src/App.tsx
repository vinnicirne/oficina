import Finance from './Finance';
import { settle } from './services/finance';
import { day, displayDate, money } from './ledger';
import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import html2pdf from 'html2pdf.js';
import { supabase } from './services/supabase';
import './index.css';

export const showToast = (message, type = 'info') => {
  window.dispatchEvent(new CustomEvent('toast', { detail: { message, type } }));
};

export const getEvolutionAPI = () => ({
  url: import.meta.env.PROD ? '/api/evolution' : import.meta.env.VITE_EVOLUTION_API_URL,
  instance: import.meta.env.VITE_EVOLUTION_INSTANCE,
  apikey: import.meta.env.VITE_EVOLUTION_API_KEY
});

export const enviarWhatsApp = async (cliente, os) => {
  if (!cliente || (!cliente.telefone && !cliente.phone)) {
    showToast('Cliente sem telefone cadastrado.', 'error');
    return;
  }
  
  let phone = (cliente.telefone || cliente.phone).replace(/\D/g, '');
  if (!phone.startsWith('55')) phone = '55' + phone;

  const { url, instance, apikey } = getEvolutionAPI();

  if (!url || !instance || !apikey) {
    showToast('WhatsApp não configurado. Adicione no .env as variáveis do Evolution API.', 'error');
    return;
  }

  try {
    const resState = await fetch(`${url}/instance/connectionState/${instance}`, { headers: { 'apikey': apikey } });
    const stateData = await resState.json();
    if (stateData?.instance?.state !== 'open') {
      showToast('WhatsApp desconectado. Vá em Configurações e escaneie o QR Code.', 'error');
      return;
    }

    const tipo = (os.status === 'ORCAMENTO' || os.status === 'AGUARDANDO_APROVACAO') ? 'Orçamento' : 'Ordem de Serviço';
    const valorTotal = (os.materiais || []).reduce((acc, m) => acc + (m.total || 0), 0) + (os.valorServico || 0) - (os.desconto || 0);
    const text = `Olá, ${cliente.firstName || cliente.nome}!\n\nSeu ${tipo} *#${(os.id || os._id).slice(-6).toUpperCase()}* foi atualizado.\n\nVeículo: ${os.equipmentId || 'N/A'}\n\n*Total:* R$ ${valorTotal.toFixed(2).replace('.', ',')}\n\nA Oficina Betel agradece a preferência!`;
    await fetch(`${url}/chat/sendPresence/${instance}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': apikey },
      body: JSON.stringify({ number: phone, delay: 2500, presence: "composing" })
    });

    showToast('Gerando e enviando PDF (aguarde)...', 'info');
    let base64Pdf = null;
    try {
      const tempDiv = document.createElement('div');
      tempDiv.style.position = 'absolute';
      tempDiv.style.left = '-9999px';
      tempDiv.style.top = '0';
      tempDiv.style.width = '800px';
      tempDiv.style.background = '#fff';
      document.body.appendChild(tempDiv);
      
      const root = createRoot(tempDiv);
      root.render(<PrintableOS os={os} client={cliente} hideActions={true} onBack={() => {}} />);
      
      await new Promise(r => setTimeout(r, 1200)); // wait for render
      
      const opt = {
        margin: 5,
        filename: `OS-${(os.id || os._id).slice(-6).toUpperCase()}.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
      };
      
      const element = tempDiv.querySelector('.print-area') || tempDiv;
      const pdfDataUri = await html2pdf().set(opt).from(element).outputPdf('datauristring');
      base64Pdf = pdfDataUri.split('base64,')[1];
      
      root.unmount();
      document.body.removeChild(tempDiv);
    } catch (err) {
      console.error('Erro ao gerar PDF', err);
    }

    if (base64Pdf) {
      // Enviar como documento (PDF)
      await fetch(`${url}/message/sendMedia/${instance}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': apikey },
        body: JSON.stringify({
          number: phone,
          mediatype: 'document',
          mimetype: 'application/pdf',
          fileName: `OS-${(os.id || os._id).slice(-6).toUpperCase()}.pdf`,
          caption: text,
          media: base64Pdf
        })
      });
    } else {
      // Enviar apenas texto se PDF falhar
      await fetch(`${url}/message/sendText/${instance}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': apikey },
        body: JSON.stringify({ number: phone, text, delay: 3000 })
      });
    }
    
    showToast('Ordem de Serviço enviada com sucesso para o WhatsApp!', 'success');
  } catch (e) {
    showToast('Erro ao enviar mensagem: ' + e.message, 'error');
  }
};

const Dashboard = ({ businessUnit, users, repairs, clients, onNavigate, onOpenOS }) => {
  const [showBirthdays, setShowBirthdays] = useState(false);
  const [filterDay, setFilterDay] = useState('');
  const [filterMonth, setFilterMonth] = useState('');
  const [filterYear, setFilterYear] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const orcamentos = repairs.filter(r => r.status === 'ORCAMENTO' || r.status === 'AGUARDANDO_APROVACAO');
  const emExecucao = repairs.filter(r => r.status === 'EM_EXECUCAO');
  const getClient = (id) => clients.find(u => u.id === id || u._id === id) || {};
  const getClientName = (id) => { const c = getClient(id); return `${c.firstName || ''} ${c.lastName || ''}`.trim(); };

  const atividadesExibidas = searchQuery 
    ? repairs.filter(r => 
        (r.id || '').toLowerCase().includes(searchQuery.toLowerCase()) || 
        (getClientName(r.clientId) || '').toLowerCase().includes(searchQuery.toLowerCase()) || 
        (r.equipmentId || '').toLowerCase().includes(searchQuery.toLowerCase()) || 
        (r.defeitoInformado || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (r.placa || '').toLowerCase().includes(searchQuery.toLowerCase())
      )
    : repairs.filter(r => ['EM_EXECUCAO', 'ORCAMENTO', 'AGUARDANDO_APROVACAO'].includes(r.status));

  const parseDate = (dateStr) => {
    if (!dateStr) return null;
    const parts = dateStr.includes('/') ? dateStr.split('/') : dateStr.split('-');
    if (parts.length !== 3) return null;
    if (dateStr.includes('/')) {
      return { day: parseInt(parts[0], 10), month: parseInt(parts[1], 10), year: parseInt(parts[2], 10) };
    } else {
      return { day: parseInt(parts[2], 10), month: parseInt(parts[1], 10), year: parseInt(parts[0], 10) };
    }
  };

  const today = new Date();
  const currentDay = today.getDate();
  const currentMonth = today.getMonth() + 1;

  const todaysBirthdays = clients.filter(u => {
    const b = parseDate(u.dataNascimento);
    return b && b.day === currentDay && b.month === currentMonth;
  });

  const getFilteredBirthdays = () => {
    return clients.filter(u => {
      const b = parseDate(u.dataNascimento);
      if (!b) return false;
      let match = true;
      if (filterDay && parseInt(filterDay, 10) !== b.day) match = false;
      if (filterMonth && parseInt(filterMonth, 10) !== b.month) match = false;
      if (filterYear && parseInt(filterYear, 10) !== b.year) match = false;
      return match;
    }).sort((a, b) => {
      const da = parseDate(a.dataNascimento);
      const db = parseDate(b.dataNascimento);
      if (da.month !== db.month) return da.month - db.month;
      return da.day - db.day;
    });
  };

  if (showBirthdays) {
    const list = getFilteredBirthdays();
    return (
      <div className="glass-card" style={{padding: '2rem'}}>
        <div style={{display:'flex', justifyContent:'space-between', marginBottom: '1.5rem'}}>
          <h3 className="section-title" style={{margin: 0}}>Lista de Aniversariantes</h3>
          <button className="btn-primary" style={{background: 'var(--text-secondary)'}} onClick={() => setShowBirthdays(false)}>⬅️ Voltar</button>
        </div>
        
        <div style={{display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '1.5rem'}}>
          <div>
            <label style={{display: 'block', fontSize: '0.85rem', marginBottom: '0.3rem'}}>Dia</label>
            <input type="number" placeholder="DD" value={filterDay} onChange={e => setFilterDay(e.target.value)} style={{padding: '0.5rem', borderRadius: '6px', border: '1px solid #e2e8f0', width: '80px'}} />
          </div>
          <div>
            <label style={{display: 'block', fontSize: '0.85rem', marginBottom: '0.3rem'}}>Mês</label>
            <input type="number" placeholder="MM" value={filterMonth} onChange={e => setFilterMonth(e.target.value)} style={{padding: '0.5rem', borderRadius: '6px', border: '1px solid #e2e8f0', width: '80px'}} />
          </div>
          <div>
            <label style={{display: 'block', fontSize: '0.85rem', marginBottom: '0.3rem'}}>Ano</label>
            <input type="number" placeholder="AAAA" value={filterYear} onChange={e => setFilterYear(e.target.value)} style={{padding: '0.5rem', borderRadius: '6px', border: '1px solid #e2e8f0', width: '100px'}} />
          </div>
          <div style={{display: 'flex', alignItems: 'flex-end'}}>
            <button className="btn-primary" onClick={() => {setFilterDay(''); setFilterMonth(''); setFilterYear('');}}>Limpar</button>
          </div>
        </div>

        <table className="data-table">
          <thead>
            <tr>
              <th>Nome</th>
              <th>Data de Nascimento</th>
              <th>Telefone</th>
              <th>Email</th>
            </tr>
          </thead>
          <tbody>
            {list.map(u => {
              const b = parseDate(u.dataNascimento);
              const isToday = b.day === currentDay && b.month === currentMonth;
              return (
                <tr key={u.id} style={{background: isToday ? '#ecfdf5' : 'transparent'}}>
                  <td>
                    <div style={{fontWeight: 600, color: isToday ? 'var(--accent-success)' : 'inherit'}}>
                      {u.firstName} {u.lastName} {isToday && '🎉'}
                    </div>
                  </td>
                  <td>{`${String(b.day).padStart(2, '0')}/${String(b.month).padStart(2, '0')}/${b.year}`}</td>
                  <td>{u.phone || '-'}</td>
                  <td>{u.email}</td>
                </tr>
              )
            })}
            {list.length === 0 && <tr><td colSpan={4}>Nenhum aniversariante encontrado para os filtros.</td></tr>}
          </tbody>
        </table>

      </div>
    );
  }

  return (
    <>
      <div className="dashboard-grid">
        <div className="glass-card">
          <div className="card-title">Faturamento Mês</div>
          <div className="card-value">R$ 0</div>
          <div className="card-trend trend-up">Integração pendente</div>
        </div>
        <div className="glass-card warning" style={{cursor: 'pointer', transition: 'transform 0.2s', ':hover': {transform: 'translateY(-2px)'}}} onClick={() => onNavigate && onNavigate('ordens')}>
          <div className="card-title">Ordens em Execução</div>
          <div className="card-value">{emExecucao.length}</div>
          <div className="card-trend" style={{color: 'var(--text-secondary)'}}>
            {orcamentos.length} orçamentos aguardando
          </div>
        </div>
        <div className="glass-card" style={{cursor: 'pointer', border: todaysBirthdays.length > 0 ? '1px solid var(--accent-success)' : 'none'}} onClick={() => setShowBirthdays(true)}>
          <div className="card-title">Aniversariantes do Dia</div>
          <div className="card-value" style={{color: todaysBirthdays.length > 0 ? 'var(--accent-success)' : 'var(--text-primary)'}}>{todaysBirthdays.length}</div>
          <div className="card-trend trend-up">Clique para ver e filtrar todos</div>
        </div>
      </div>

      <h3 className="section-title">Busca Geral & Últimas Atividades</h3>
      <input 
        type="text" placeholder="🔍 Buscar OS, Orçamento, Placa, Cliente ou Veículo..." 
        value={searchQuery}
        onChange={e => setSearchQuery(e.target.value)}
        style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0', marginBottom: '1rem'}}
      />
      <div style={{overflowX: 'auto'}}><table className="data-table">
        <thead>
          <tr>
            <th>ID</th>
            <th>Cliente</th>
            <th>Veículo</th>
            <th>Serviço / Defeito</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {atividadesExibidas.map(r => (
            <tr key={r.id} style={{cursor: 'pointer'}} onClick={() => onOpenOS && onOpenOS(r)}>
              <td style={{fontWeight: 600}}>#{r.id.slice(-6)}</td>
              <td><div style={{fontWeight: 600, color: 'var(--text-primary)'}}>{getClientName(r.clientId)}</div></td>
              <td><div style={{fontWeight: 500, color: 'var(--text-secondary)'}}>{r.equipmentId || '-'} {r.placa ? `(${r.placa})` : ''}</div></td>
              <td><div style={{fontWeight: 700, color: 'var(--text-primary)', textTransform: 'uppercase'}}>{r.defeitoInformado || r.servicoSolicitado || '-'}</div></td>
              <td><span className={`badge ${r.status === 'EM_EXECUCAO' ? 'in-progress' : (r.status === 'FINALIZADO' || r.status === 'CONCLUIDO' || r.status === 'PAGO') ? 'success' : 'pending'}`}>{r.status}</span></td>
            </tr>
          ))}
          {atividadesExibidas.length === 0 && <tr><td colSpan={5}>Nenhum registro encontrado.</td></tr>}
        </tbody>
      </table></div>
    </>
  );
};

const ClientCreditProfile = ({ client, onClose, onUpdateClient }) => {
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchTransactions();
  }, [client]);

  const fetchTransactions = async () => {
    try {
      const res = await supabase.from('transactions').select('*').eq('clientId', client._id || client.id);
      if (res.error) throw res.error;
      setTransactions(res.data.filter(t => t.type !== 'EXPENSE'));
    } catch (e) {
      showToast('Falha ao carregar as faturas.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handlePay = async (txId) => {
    try {
      await settle(txId, client.businessUnit, true);
      fetchTransactions();
      onUpdateClient(); // refresh client data to update score
    } catch (e) {
      alert('Erro ao processar pagamento');
    }
  };

  const handleUnpay = async (txId) => {
    if(!window.confirm('Tem certeza que deseja desfazer este pagamento? O score do cliente será reajustado.')) return;
    try {
      await settle(txId, client.businessUnit, false);
      fetchTransactions();
      onUpdateClient();
    } catch (e) {
      alert('Erro ao desfazer pagamento');
    }
  };

  const handleDeleteTx = async (txId) => {
    if(!window.confirm('Tem certeza que deseja excluir esta fatura permanentemente?')) return;
    try {
      await supabase.from('transactions').delete().eq('id', txId);
      fetchTransactions();
      onUpdateClient();
    } catch (e) {
      alert('Erro ao excluir fatura');
    }
  };

  const score = client.creditScore || 500;
  const statusColor = score >= 700 ? 'var(--accent-success)' : score < 400 ? 'var(--accent-main)' : '#f59e0b';
  const statusText = score >= 700 ? 'BOM PAGADOR' : score < 400 ? 'MAL PAGADOR' : 'INTERMEDIÁRIO';
  
  const ltv = transactions.filter(t => t.status === 'PAID').reduce((acc, t) => acc + Number(t.amount || 0), 0);

  return (
    <div className="glass-card" style={{padding: '2rem'}}>
      <div style={{display:'flex', justifyContent:'space-between', marginBottom: '1.5rem'}}>
        <h3 className="section-title" style={{margin: 0}}>Perfil Financeiro: {client.firstName}</h3>
        <button className="btn-primary" style={{background: 'var(--text-secondary)'}} onClick={onClose}>⬅️ Voltar</button>
      </div>

      <div style={{display: 'flex', gap: '2rem', marginBottom: '2rem', flexWrap: 'wrap'}}>
        <div style={{flex: '1 1 250px', textAlign: 'center', padding: '2rem', background: '#f8fafc', borderRadius: '12px', border: `2px solid ${statusColor}`}}>
          <div style={{fontSize: '3.5rem', fontWeight: 800, color: statusColor}}>{score}</div>
          <div style={{fontSize: '1rem', fontWeight: 600, color: 'var(--text-secondary)'}}>Score de Crédito</div>
          <div style={{marginTop: '0.8rem', display: 'inline-block', padding: '0.4rem 1.2rem', background: statusColor, color: '#fff', borderRadius: '20px', fontWeight: 700, fontSize: '0.9rem'}}>
            {statusText}
          </div>
        </div>
        <div style={{flex: '2 1 300px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '1.2rem', padding: '1rem'}}>
           <div style={{fontSize: '1.1rem'}}><strong>Status do Cliente:</strong> <span style={{color: client.creditStatus === 'BLOCKED' ? 'var(--accent-main)' : 'var(--accent-success)', fontWeight: 700}}>{client.creditStatus === 'BLOCKED' ? 'BLOQUEADO' : 'ATIVO'}</span></div>
           <div style={{fontSize: '1.1rem'}}><strong>Cliente Recorrente:</strong> {transactions.length > 2 ? 'Sim 🌟' : 'Não'}</div>
           <div style={{fontSize: '1.1rem'}}><strong>LTV (Total Gasto):</strong> R$ {ltv.toFixed(2)}</div>
           <div style={{fontSize: '1.1rem'}}><strong>Vencimento Padrão:</strong> Todo dia {client.diaVencimento || 10}</div>
           {score >= 700 && <div style={{color: 'var(--accent-success)', fontWeight: 600, marginTop: '0.5rem'}}>💡 Sugestão: Este é um excelente cliente, considere aumentar o limite de crédito dele a cada 3 meses!</div>}
           {score < 400 && <div style={{color: 'var(--accent-main)', fontWeight: 600, marginTop: '0.5rem'}}>⚠️ Cuidado: Este cliente possui histórico frequente de atrasos. Não ofereça limite alto.</div>}
        </div>
      </div>

      <h4 style={{marginBottom: '1rem', fontSize: '1.2rem', color: 'var(--text-primary)'}}>Histórico de Faturas e Serviços</h4>
      <div style={{overflowX: 'auto'}}><table className="data-table">
        <thead>
          <tr>
            <th>Vencimento</th>
            <th>Descrição</th>
            <th>Valor</th>
            <th>Status</th>
            <th>Ações</th>
          </tr>
        </thead>
        <tbody>
          {transactions.map(tx => {
            const isOverdue = tx.dueDate && day(tx.dueDate) < day() && tx.status === 'PENDING';
            return (
            <tr key={tx._id || tx.id}>
              <td>{displayDate(tx.dueDate ? day(tx.dueDate) : '')}</td>
              <td>{tx.description}</td>
              <td style={{fontWeight: 600}}>{money(Math.round(Number(tx.amount) * 100))}</td>
              <td>
                <span className={`badge ${tx.status === 'PAID' ? 'in-progress' : isOverdue ? 'pending' : ''}`} style={isOverdue ? {background: 'var(--accent-main)', color: '#fff'} : tx.status === 'PENDING' ? {background: '#f59e0b', color: '#fff'} : {}}>
                  {tx.status === 'PAID' ? 'PAGO' : isOverdue ? 'EM ATRASO' : 'A PAGAR'}
                </span>
              </td>
              <td style={{display: 'flex', gap: '0.4rem'}}>
                {tx.status === 'PENDING' && (
                  <button className="btn-primary" style={{padding: '0.4rem 0.8rem', fontSize: '0.8rem'}} onClick={() => handlePay(tx._id || tx.id)}>💳 Registrar Pagamento</button>
                )}
                {tx.status === 'PAID' && (
                  <button className="btn-primary" style={{background: '#f59e0b', padding: '0.4rem 0.8rem', fontSize: '0.8rem'}} onClick={() => handleUnpay(tx._id || tx.id)} title="Desfazer Pagamento">↩️ Desfazer</button>
                )}
                <button className="btn-primary" style={{background: '#ef4444', padding: '0.4rem 0.6rem', fontSize: '0.9rem'}} onClick={() => handleDeleteTx(tx._id || tx.id)} title="Excluir Fatura">🗑️</button>
              </td>
            </tr>
          )})}
          {transactions.length === 0 && <tr><td colSpan={5}>Nenhuma movimentação encontrada.</td></tr>}
        </tbody>
      </table></div>
    </div>
  );
};

const Clientes = ({ clients, fetchClients }) => {
  const [showModal, setShowModal] = useState(false);
  const [viewingCredit, setViewingCredit] = useState(null);
  const [loading, setLoading] = useState(false);
  const [mensagem, setMensagem] = useState('');
  const [expandedRows, setExpandedRows] = useState({});
  
  const toggleRow = (id, e) => {
    if (e && e.target.closest('button')) return;
    setExpandedRows(prev => ({...prev, [id]: !prev[id]}));
  };
  
  const [editingClient, setEditingClient] = useState(null);
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    limiteCredito: '',
    cnpj: '',
    inscricaoEstadual: '',
    dataNascimento: '',
    endereco: '',
    numero: '',
    complemento: '',
    bairro: '',
    cidade: '',
    cep: '',
    uf: '',
    diaVencimento: '10',
    creditStatus: 'ACTIVE'
  });

  const resetForm = () => {
    setEditingClient(null);
    setFormData({
      firstName: '', lastName: '', email: '', phone: '', limiteCredito: '',
      cnpj: '', inscricaoEstadual: '', dataNascimento: '', endereco: '',
      numero: '', complemento: '', bairro: '', cidade: '', cep: '', uf: ''
    });
  };

  const handleEdit = (client) => {
    setEditingClient(client);
    setFormData({
      firstName: client.firstName || '',
      lastName: client.lastName || '',
      email: client.email || '',
      phone: client.phone || '',
      limiteCredito: client.limiteCredito !== undefined ? client.limiteCredito : '',
      cnpj: client.cnpj || '',
      inscricaoEstadual: client.inscricaoEstadual || '',
      dataNascimento: client.dataNascimento || '',
      endereco: client.endereco || '',
      numero: client.numero || '',
      complemento: client.complemento || '',
      bairro: client.bairro || '',
      cidade: client.cidade || '',
      cep: client.cep || '',
      uf: client.uf || '',
      diaVencimento: client.diaVencimento || '10',
      creditStatus: client.creditStatus || 'ACTIVE'
    });
    setShowModal(true);
  };

  const handleDelete = async (client) => {
    if (window.confirm(`Tem certeza que deseja excluir o cliente ${client.firstName}?`)) {
      try {
        await supabase.from('clients').delete().eq('id', client.id || client._id);
        fetchClients();
      } catch (err) {
        console.error(err);
        alert('Erro ao excluir cliente.');
      }
    }
  };

  const handleCepChange = async (e) => {
    let cep = e.target.value.replace(/\D/g, '');
    setFormData({...formData, cep: e.target.value});
    if (cep.length === 8) {
      try {
        const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
        const data = await res.json();
        if (!data.erro) {
          setFormData(prev => ({
            ...prev,
            endereco: data.logradouro || '',
            bairro: data.bairro || '',
            cidade: data.localidade || '',
            uf: data.uf || ''
          }));
        }
      } catch (err) {
        console.error("Erro ao buscar CEP", err);
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMensagem('');
    try {
      const payload = {
        ...formData,
        limiteCredito: formData.limiteCredito !== '' ? Number(formData.limiteCredito) : 0,
        businessUnit: localStorage.getItem('unit') || 'OFICINA'
      };

      if (editingClient) {
        const { error } = await supabase.from('clients').update(payload).eq('id', editingClient.id || editingClient._id);
        if (error) throw error;
        setMensagem('✅ Cliente atualizado com sucesso!');
        await supabase.from('logs').insert([{ id: crypto.randomUUID(), userId: localStorage.getItem('userId'), userName: localStorage.getItem('userName'), action: 'UPDATE', resource: 'Cliente', details: `Cliente ${payload.firstName} editado`, businessUnit: payload.businessUnit }]);
      } else {
        payload.id = crypto.randomUUID();
        const { error } = await supabase.from('clients').insert([payload]);
        if (error) throw error;
        setMensagem('✅ Cliente cadastrado com sucesso!');
        await supabase.from('logs').insert([{ id: crypto.randomUUID(), userId: localStorage.getItem('userId'), userName: localStorage.getItem('userName'), action: 'CREATE', resource: 'Cliente', details: `Cliente ${payload.firstName} cadastrado`, businessUnit: payload.businessUnit }]);
      }
      
      fetchClients();
      setTimeout(() => {
        setShowModal(false);
        resetForm();
      }, 2000);
    } catch (error) {
      setMensagem(editingClient ? '❌ Erro ao atualizar cliente.' : '❌ Erro ao cadastrar cliente.');
    } finally {
      setLoading(false);
    }
  };

  if (viewingCredit) {
    return <ClientCreditProfile client={viewingCredit} onClose={() => setViewingCredit(null)} onUpdateClient={() => { fetchClients(); setViewingCredit(null); }} />;
  }

  if (showModal) {
    return (
      <div className="glass-card" style={{padding: '2rem'}}>
        <div style={{display:'flex', justifyContent:'space-between', marginBottom: '1.5rem'}}>
          <h3 className="section-title" style={{margin: 0}}>{editingClient ? 'Editar Cliente' : 'Novo Cliente'}</h3>
          <button className="btn-primary" style={{background: 'var(--text-secondary)'}} onClick={() => { setShowModal(false); resetForm(); }}>⬅️ Voltar</button>
        </div>
        <form onSubmit={handleSubmit} style={{display: 'flex', flexDirection: 'column', gap: '1rem'}}>
          <h4 style={{margin: '0 0 -0.5rem 0', color: 'var(--text-secondary)'}}>Dados Pessoais / Contato</h4>
          <div className="form-row">
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Nome da Empresa / Cliente</label>
              <input type="text" value={formData.firstName} onChange={e => setFormData({...formData, firstName: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} required />
            </div>
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Contato / Sobrenome</label>
              <input type="text" value={formData.lastName} onChange={e => setFormData({...formData, lastName: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} required />
            </div>
          </div>
          <div className="form-row">
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Email</label>
              <input type="email" value={formData.email} onChange={e => setFormData({...formData, email: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} required />
            </div>
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Telefone / Celular</label>
              <input type="text" value={formData.phone} onChange={e => setFormData({...formData, phone: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
          </div>

          <div className="form-row">
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>CNPJ / CPF</label>
              <input type="text" value={formData.cnpj} onChange={e => setFormData({...formData, cnpj: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Inscrição Estadual</label>
              <input type="text" value={formData.inscricaoEstadual} onChange={e => setFormData({...formData, inscricaoEstadual: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Data de Nascimento (DD/MM/AAAA)</label>
              <input type="text" placeholder="Ex: 20/05/1990" maxLength={10} value={formData.dataNascimento} onChange={e => {
                let val = e.target.value.replace(/\D/g, '');
                if (val.length > 2) val = val.substring(0, 2) + '/' + val.substring(2);
                if (val.length > 5) val = val.substring(0, 5) + '/' + val.substring(5, 9);
                setFormData({...formData, dataNascimento: val});
              }} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
          </div>

          <h4 style={{margin: '1rem 0 -0.5rem 0', color: 'var(--text-secondary)'}}>Endereço</h4>
          <div className="form-row">
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>CEP</label>
              <input type="text" placeholder="Apenas números" maxLength="9" value={formData.cep} onChange={handleCepChange} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
            <div style={{flex: 2}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Cidade</label>
              <input type="text" value={formData.cidade} onChange={e => setFormData({...formData, cidade: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>UF</label>
              <input type="text" value={formData.uf} onChange={e => setFormData({...formData, uf: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
          </div>
          <div className="form-row" style={{marginTop: '1rem'}}>
            <div style={{flex: 2}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Endereço / Logradouro</label>
              <input type="text" value={formData.endereco} onChange={e => setFormData({...formData, endereco: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Número</label>
              <input type="text" value={formData.numero} onChange={e => setFormData({...formData, numero: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
          </div>
          <div className="form-row" style={{marginTop: '1rem'}}>
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Complemento</label>
              <input type="text" value={formData.complemento} onChange={e => setFormData({...formData, complemento: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Bairro</label>
              <input type="text" value={formData.bairro} onChange={e => setFormData({...formData, bairro: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
          </div>

          <h4 style={{margin: '1rem 0 -0.5rem 0', color: 'var(--text-secondary)'}}>Financeiro</h4>
          <div className="form-row">
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Limite de Crédito Inicial (R$)</label>
              <input type="number" value={formData.limiteCredito} onChange={e => setFormData({...formData, limiteCredito: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Dia de Vencimento Padrão</label>
              <input type="number" min="1" max="31" value={formData.diaVencimento} onChange={e => setFormData({...formData, diaVencimento: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Status do Crédito</label>
              <select value={formData.creditStatus} onChange={e => setFormData({...formData, creditStatus: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}}>
                <option value="ACTIVE">ATIVO</option>
                <option value="BLOCKED">BLOQUEADO</option>
              </select>
            </div>
          </div>

          {mensagem && (
            <div style={{padding: '1rem', borderRadius: '8px', background: mensagem.includes('✅') ? '#ecfdf5' : '#fef2f2', color: mensagem.includes('✅') ? 'var(--accent-success)' : 'var(--accent-main)', fontWeight: 600}}>
              {mensagem}
            </div>
          )}

          <button type="submit" className="btn-primary" style={{padding: '1rem', marginTop: '1rem'}} disabled={loading}>
            {loading ? 'Salvando...' : editingClient ? 'Salvar Alterações' : 'Cadastrar Cliente'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <>
      <div style={{display: 'flex', justifyContent: 'space-between', marginBottom: '2rem'}}>
        <h3 className="section-title" style={{margin: 0}}>Gestão de Clientes e Crédito</h3>
        <button className="btn-primary" onClick={() => { resetForm(); setShowModal(true); }}>+ Novo Cliente</button>
      </div>
      <table className="data-table">
        <thead>
          <tr>
            <th>Nome</th>
            <th>Email</th>
            <th>Telefone</th>
            <th>Limite de Crédito</th>
            <th style={{textAlign: 'right'}}>Ações</th>
          </tr>
        </thead>
        <tbody>
          {clients.map(c => {
            const rowId = c._id || c.id;
            const isExpanded = expandedRows[rowId];
            return (
              <tr key={rowId} className={`expandable-mobile ${isExpanded ? 'expanded-row' : ''}`} onClick={(e) => toggleRow(rowId, e)}>
                <td>
                  <div style={{fontWeight: 600, display: 'flex', justifyContent: 'space-between', alignItems: 'center'}}>
                    <span>{c.firstName} {c.lastName}</span>
                    <span className="mobile-only-caret" style={{fontSize: '0.8rem', color: '#94a3b8'}}>{isExpanded ? '▲' : '▼'}</span>
                  </div>
                </td>
                <td>{c.email}</td>
                <td>{c.phone || '-'}</td>
                <td style={{fontWeight: 600, color: 'var(--accent-success)'}}>R$ {c.limiteCredito || 0}</td>
                <td style={{textAlign: 'right'}}>
                  <button onClick={(e) => { e.stopPropagation(); setViewingCredit(c); }} style={{background: 'transparent', border: 'none', cursor: 'pointer', marginRight: '10px', fontSize: '1.2rem'}} title="Ver Crédito">💳</button>
                  <button onClick={(e) => { e.stopPropagation(); handleEdit(c); }} style={{background: 'transparent', border: 'none', cursor: 'pointer', marginRight: '10px', fontSize: '1.2rem'}} title="Editar">✏️</button>
                  <button onClick={(e) => { e.stopPropagation(); handleDelete(c); }} style={{background: 'transparent', border: 'none', cursor: 'pointer', fontSize: '1.2rem'}} title="Excluir">🗑️</button>
                </td>
              </tr>
            );
          })}
          {clients.length === 0 && <tr><td colSpan={5}>Nenhum cliente cadastrado.</td></tr>}
        </tbody>
      </table>

    </>
  );
};

const orderContactFields = [
  { key: 'companyName', label: 'Nome da empresa' },
  { key: 'companyPhone', label: 'Telefone / WhatsApp da empresa', inputMode: 'tel' },
  { key: 'companyEmail', label: 'E-mail da empresa', inputMode: 'email' },
  { key: 'clientName', label: 'Nome do cliente' },
  { key: 'clientPhone', label: 'Telefone / WhatsApp do cliente', inputMode: 'tel' },
  { key: 'clientEmail', label: 'E-mail do cliente', inputMode: 'email' },
];

function normalizeOrderContacts(values) {
  const entries = orderContactFields
    .map(({ key }) => [key, values?.[key]?.trim()])
    .filter(([, value]) => value);
  return entries.length ? Object.fromEntries(entries) : null;
}

const OrderContactFields = ({ value, onChange }) => (
  <details style={{margin: '1rem 0'}}>
    <summary style={{cursor: 'pointer', fontWeight: 600}}>Nome e contatos na OS (opcional)</summary>
    <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', gap: '0.75rem', marginTop: '0.75rem'}}>
      {orderContactFields.map(({ key, label, inputMode }) => (
        <label key={key} style={{display: 'grid', gap: '0.25rem', fontSize: '0.85rem'}}>
          {label}
          <input
            type="text"
            inputMode={inputMode}
            value={value?.[key] || ''}
            onChange={e => onChange({ ...value, [key]: e.target.value })}
            style={{width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid #ccc'}}
          />
        </label>
      ))}
    </div>
  </details>
);

const NovaOSModal = ({ clients, inventories, businessUnit, fetchRepairs, onClose, onNavigate }) => {
  const [loading, setLoading] = useState(false);
  const [mensagem, setMensagem] = useState('');
  const [novaOSForm, setNovaOSForm] = useState({ clientId: '', equipmentId: '', placa: '', materiais: [], observacao: '', status: 'ORCAMENTO', contacts: null });
  const [novoMaterial, setNovoMaterial] = useState({ descricao: '', quantidade: 1, precoUnitario: '', tipo: 'produto' });

  const handleAddMaterial = () => {
    if (!novoMaterial.descricao || !novoMaterial.precoUnitario) return;
    const material = {
      ...novoMaterial,
      precoUnitario: Number(novoMaterial.precoUnitario),
      quantidade: Number(novoMaterial.quantidade),
      total: Number(novoMaterial.precoUnitario) * Number(novoMaterial.quantidade)
    };
    setNovaOSForm({
      ...novaOSForm,
      materiais: [...(novaOSForm.materiais || []), material]
    });
    setNovoMaterial({ descricao: '', quantidade: 1, precoUnitario: '', tipo: 'produto' });
  };

  const handleRemoveMaterial = (index) => {
    const newMateriais = [...novaOSForm.materiais];
    newMateriais.splice(index, 1);
    setNovaOSForm({ ...novaOSForm, materiais: newMateriais });
  };

  const handleCreateOS = async (e) => {
    e.preventDefault();
    if (loading || mensagem.startsWith('✅')) return;
    if (!novaOSForm.clientId || novaOSForm.materiais.length === 0) {
      setMensagem('Preencha todos os campos e adicione pelo menos um serviço ou peça.');
      return;
    }
    setLoading(true);
    setMensagem('');
    const materiaisList = novaOSForm.materiais;
    const contacts = normalizeOrderContacts(novaOSForm.contacts);

    try {
      const { error } = await supabase.from('repairs').insert([{
        id: crypto.randomUUID(),
        clientId: novaOSForm.clientId,
        equipmentId: novaOSForm.equipmentId,
        defeitoInformado: novaOSForm.placa,
        servicoSolicitado: materiaisList.map(({ descricao }) => descricao.trim()).join(', '),
        materiais: materiaisList,
        observacao: novaOSForm.observacao,
        status: novaOSForm.status,
        businessUnit,
        ...(contacts ? { contacts } : {}),
      }]);
      if (error) throw error;
      setMensagem('✅ Sucesso! Registro criado.');
      fetchRepairs();
      setTimeout(() => { 
        onClose();
        if (novaOSForm.status !== 'EM_EXECUCAO' && onNavigate) {
          onNavigate('orcamentos');
        } else if (novaOSForm.status === 'EM_EXECUCAO' && onNavigate) {
          onNavigate('ordens');
        }
      }, 2000);
    } catch (error) {
      setMensagem(`❌ Não foi possível criar o registro. ${error.message || ''}`.trim());
    } finally {
      setLoading(false);
    }
  };

  return (
      <div className="glass-card" style={{maxWidth: '600px', margin: '0 auto'}}>
        <div style={{display:'flex', justifyContent:'space-between'}}>
           <h3 className="section-title">
             {novaOSForm.status === 'ORCAMENTO' ? 'Criar Novo Orçamento' : 'Criar Nova Ordem de Serviço'}
           </h3>
           <button onClick={onClose} style={{cursor:'pointer', border:'none', background:'none'}}>⬅️ Voltar</button>
        </div>
        <form onSubmit={handleCreateOS}>
          <div style={{marginBottom: '1rem'}}>
            <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Cliente</label>
            <select value={novaOSForm.clientId} onChange={e => setNovaOSForm({...novaOSForm, clientId: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}}>
              <option value="">Selecione um Cliente</option>
              {clients.map(c => <option key={c.id || c._id} value={c.id || c._id}>{c.firstName} {c.lastName}</option>)}
            </select>
          </div>
          <div style={{marginBottom: '1rem'}}>
            <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Como deseja iniciar?</label>
            <select value={novaOSForm.status} onChange={e => setNovaOSForm({...novaOSForm, status: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}}>
              <option value="ORCAMENTO">Orçamento</option>
              <option value="EM_EXECUCAO">Ordem de Serviço</option>
            </select>
          </div>
          <div style={{display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '1rem'}}>
            <div style={{flex: 2}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Veículo (Modelo)</label>
              <input type="text" placeholder="Ex: Toyota Corolla" value={novaOSForm.equipmentId} onChange={e => setNovaOSForm({...novaOSForm, equipmentId: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
            <div style={{flex: 1}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Placa</label>
              <input type="text" placeholder="DEF-5555" value={novaOSForm.placa} onChange={e => setNovaOSForm({...novaOSForm, placa: e.target.value})} style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} />
            </div>
          </div>
          <div style={{marginBottom: '1rem'}}>
            <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Serviços Solicitados (Pesquise e Adicione)</label>
            {/* Adicionar Material/Serviço (Mesmo do EditorDeOS) */}
            <div style={{background: '#f8fafc', padding: '1rem', borderRadius: '8px', marginBottom: '1rem', border: '1px solid #e2e8f0'}}>
              <h4 style={{marginBottom: '1rem', fontSize: '0.9rem'}}>Adicionar Novo Item</h4>
              <div style={{display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end'}}>
                <div style={{flex: 2, minWidth: '200px'}}>
                  <label style={{display:'block', fontSize:'0.75rem', fontWeight:600, marginBottom: '0.2rem'}}>Item / Serviço</label>
                  <input list="inventory-list-nova" value={novoMaterial.descricao} onChange={e => {
                    const selected = (inventories || []).find(i => i.descricao === e.target.value);
                    if (selected) {
                      setNovoMaterial({...novoMaterial, descricao: selected.descricao, precoUnitario: selected.valorVenda, tipo: 'produto'});
                    } else {
                      setNovoMaterial({...novoMaterial, descricao: e.target.value});
                    }
                  }} placeholder="Digite ou selecione..." style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc', fontSize: '0.85rem'}} />
                  <datalist id="inventory-list-nova">
                    {(inventories || []).map(i => (
                      <option key={i.id || i._id} value={i.descricao}>{i.descricao} - R$ {i.valorVenda?.toFixed(2)}</option>
                    ))}
                  </datalist>
                </div>
                <div style={{flex: 1, minWidth: '100px'}}>
                  <label style={{display:'block', fontSize:'0.75rem', fontWeight:600, marginBottom: '0.2rem'}}>Tipo</label>
                  <select value={novoMaterial.tipo || 'produto'} onChange={e => setNovoMaterial({...novoMaterial, tipo: e.target.value})} style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc', fontSize: '0.85rem'}}>
                    <option value="produto">Peça</option>
                    <option value="servico">Serviço</option>
                  </select>
                </div>
                <div style={{flex: 1, minWidth: '60px'}}>
                  <label style={{display:'block', fontSize:'0.75rem', fontWeight:600, marginBottom: '0.2rem'}}>Qtd</label>
                  <input type="number" value={novoMaterial.quantidade} onChange={e => setNovoMaterial({...novoMaterial, quantidade: e.target.value})} style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc', fontSize: '0.85rem'}} />
                </div>
                <div style={{flex: 1, minWidth: '80px'}}>
                  <label style={{display:'block', fontSize:'0.75rem', fontWeight:600, marginBottom: '0.2rem'}}>Valor (R$)</label>
                  <input type="number" value={novoMaterial.precoUnitario} onChange={e => setNovoMaterial({...novoMaterial, precoUnitario: e.target.value})} style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc', fontSize: '0.85rem'}} />
                </div>
                <button type="button" onClick={handleAddMaterial} className="btn-primary" style={{padding: '0.6rem 1rem', fontSize: '0.85rem'}}>+ Add</button>
              </div>
            </div>

            <div style={{marginBottom: '1rem'}}>
              <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Itens Lançados</label>
              <div style={{overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: '8px'}}>
                <table className="data-table" style={{margin: 0}}>
                  <thead><tr><th>Tipo</th><th>Item</th><th>Qtd</th><th>Unit.</th><th>Total</th><th>Ação</th></tr></thead>
                  <tbody>
                    {(novaOSForm.materiais || []).map((m, i) => (
                      <tr key={i}>
                        <td><span style={{padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem', background: m.tipo === 'servico' ? '#e0e7ff' : '#f3f4f6', color: m.tipo === 'servico' ? '#3730a3' : '#374151', fontWeight: 600}}>{m.tipo === 'servico' ? 'Serviço' : 'Peça'}</span></td>
                        <td style={{fontSize: '0.85rem'}}>{m.descricao}</td><td style={{fontSize: '0.85rem'}}>{m.quantidade}</td><td style={{fontSize: '0.85rem'}}>R$ {m.precoUnitario}</td><td style={{fontSize: '0.85rem'}}>R$ {m.total}</td>
                        <td><button type="button" onClick={() => handleRemoveMaterial(i)} style={{background:'transparent', border:'none', color:'red', cursor:'pointer', fontWeight: 'bold'}}>X</button></td>
                      </tr>
                    ))}
                    {(!novaOSForm.materiais || novaOSForm.materiais.length === 0) && <tr><td colSpan="6" style={{textAlign: 'center', fontSize: '0.85rem'}}>Nenhum item lançado.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <OrderContactFields value={novaOSForm.contacts} onChange={contacts => setNovaOSForm(form => ({ ...form, contacts }))} />
          <div style={{marginBottom: '1rem'}}>
            <label style={{display: 'block', marginBottom: '0.5rem', fontWeight: 600}}>Observação Escrita (Opcional)</label>
            <textarea value={novaOSForm.observacao} onChange={e => setNovaOSForm({...novaOSForm, observacao: e.target.value})} rows="3" style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} placeholder="Anotações sobre a OS..."></textarea>
          </div>
          {mensagem && (
            <div style={{padding: '1rem', marginBottom: '1rem', borderRadius: '8px', background: mensagem.includes('✅') ? '#ecfdf5' : '#fef2f2', color: mensagem.includes('✅') ? 'var(--accent-success)' : 'var(--accent-main)', fontWeight: 600}}>
              {mensagem}
            </div>
          )}
          <button type="submit" className="btn-primary" style={{width: '100%'}} disabled={loading || mensagem.startsWith('✅')}>
            {loading ? 'Salvando...' : (novaOSForm.status === 'ORCAMENTO' ? 'Criar Orçamento' : 'Criar OS')}
          </button>
        </form>
      </div>
  );
};

const OrcamentoToOS = ({ clients, repairs, fetchRepairs, inventories, onNavigate }) => {
  const [loading, setLoading] = useState(false);
  const [mensagem, setMensagem] = useState('');
  const [selectedRepair, setSelectedRepair] = useState(null);
  const [editingOS, setEditingOS] = useState(null);
  const [showNovaOS, setShowNovaOS] = useState(false);
  const [viewingService, setViewingService] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const businessUnit = localStorage.getItem('unit') || 'OFICINA';

  const orcamentos = repairs.filter(r => r.status === 'ORCAMENTO');
  const getClient = (id) => clients.find(u => u.id === id || u._id === id) || {};
  const getClientName = (id) => { const c = getClient(id); return `${c.firstName || ''} ${c.lastName || ''}`.trim(); };

  const handleApprove = async () => {
    setLoading(true);
    setMensagem('');
    try {
      const { error } = await supabase.from('repairs').update({ status: 'EM_EXECUCAO' }).eq('id', selectedRepair.id || selectedRepair._id);
      if (error) throw error;
      setMensagem('✅ Sucesso! Status alterado para "Em Execução". A cobrança será feita na finalização.');
      fetchRepairs();
    } catch (error) {
      setMensagem('❌ Erro na API: Não foi possível aprovar a OS.');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteOS = async (repair) => {
    if (window.confirm(`Tem certeza que deseja excluir a OS #${repair.id.slice(-6)}?`)) {
      try {
        const { error } = await supabase.from('repairs').delete().eq('id', repair.id || repair._id);
        if (error) throw error;
        fetchRepairs();
      } catch (err) {
        console.error(err);
        alert('Erro ao excluir OS.');
      }
    }
  };

  if (editingOS) {
    return <EditorDeOS repair={editingOS} fetchRepairs={fetchRepairs} inventories={inventories} onClose={() => setEditingOS(null)} />;
  }

  if (showNovaOS) {
    return <NovaOSModal clients={clients} inventories={inventories} businessUnit={businessUnit} fetchRepairs={fetchRepairs} onClose={() => setShowNovaOS(false)} onNavigate={onNavigate} />;
  }

  if (!selectedRepair) {
    return (
      <>
        <div style={{display: 'flex', justifyContent: 'space-between', marginBottom: '2rem'}}>
          <h3 className="section-title" style={{margin: 0}}>Selecione um Orçamento para Aprovar</h3>
          <button className="btn-primary" onClick={() => setShowNovaOS(true)}>+ Novo Orçamento</button>
        </div>
        <input 
          type="text" placeholder="🔍 Pesquisar por cliente, veículo ou placa..." 
          onChange={e => setSearchTerm(e.target.value)}
          style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0', marginBottom: '1rem'}}
        />
        <div style={{overflowX: 'auto'}}><table className="data-table">
          <thead><tr><th>ID</th><th>Cliente</th><th>Veículo</th><th>Placa</th><th>Status</th><th>Ação</th></tr></thead>
          <tbody>
            {orcamentos.filter(r => (r.id || '').toLowerCase().includes(searchTerm.toLowerCase()) || (r.defeitoInformado || '').toLowerCase().includes(searchTerm.toLowerCase()) || (getClientName(r.clientId) || '').toLowerCase().includes(searchTerm.toLowerCase()) || (r.equipmentId || '').toLowerCase().includes(searchTerm.toLowerCase())).map(r => {
              const client = getClient(r.clientId);
              return (
                <tr key={r.id} onDoubleClick={() => setSelectedRepair(r)} style={{cursor: 'pointer'}} title="Dê 2 cliques para visualizar">
                  <td style={{fontWeight: 600}}>#{r.id.slice(-6)}</td>
                  <td>{getClientName(r.clientId)}</td>
                  <td style={{fontWeight: 500, color: 'var(--text-secondary)'}}>{r.equipmentId || '-'}</td>
                  <td style={{fontWeight: 700, textTransform: 'uppercase'}}>{r.defeitoInformado || '-'}</td>
                  <td>
                    <span style={{padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.8rem', background: '#e0e7ff', color: '#3730a3'}}>
                      Orçamento
                    </span>
                  </td>
                  <td style={{display: 'flex', gap: '0.4rem', whiteSpace: 'nowrap'}}>
                    <button className="btn-primary" style={{background: '#f59e0b', padding: '0.3rem 0.6rem', fontSize: '0.75rem'}} onClick={() => setEditingOS(r)} title="Editar">✏️</button>
                    <button className="btn-primary" style={{padding: '0.3rem 0.6rem', fontSize: '0.75rem'}} onClick={() => setSelectedRepair(r)} title="Visualizar">👁️</button>
                    <button className="btn-primary" style={{background: '#22c55e', padding: '0.3rem 0.6rem', fontSize: '0.75rem'}} onClick={(e) => { e.stopPropagation(); enviarWhatsApp(client, r); }} title="Enviar no WhatsApp">💬</button>
                    <button className="btn-primary" style={{background: '#ef4444', padding: '0.3rem 0.6rem', fontSize: '0.75rem'}} onClick={(e) => { e.stopPropagation(); handleDeleteOS(r); }} title="Excluir">🗑️</button>
                  </td>
                </tr>
              )
            })}
            {orcamentos.length === 0 && <tr><td colSpan={5}>Nenhum orçamento pendente.</td></tr>}
          </tbody>
        </table></div>
        
        {viewingService && (
          <div className="modal-overlay" onClick={() => setViewingService(null)}>
            <div className="glass-card" style={{maxWidth: '500px', width: '90%'}} onClick={e => e.stopPropagation()}>
              <h3 className="section-title">Informações do Serviço</h3>
              <div style={{background: '#f8fafc', padding: '1rem', borderRadius: '8px', marginTop: '1rem'}}>
                <p style={{whiteSpace: 'pre-wrap', lineHeight: '1.5'}}>{viewingService.servicoSolicitado}</p>
              </div>
              <button className="btn-primary" style={{marginTop: '1.5rem', width: '100%'}} onClick={() => setViewingService(null)}>Fechar</button>
            </div>
          </div>
        )}
      </>
    )
  }

  const client = getClient(selectedRepair.clientId);
  const total = (selectedRepair.materiais || []).reduce((acc, m) => acc + (m.total || 0), 0);

  return (
    <>
      <div style={{display: 'flex', gap: '2rem'}}>
        <div className="glass-card" style={{flex: 1}}>
          <div style={{display:'flex', justifyContent:'space-between'}}>
             <h3 className="section-title">Aprovar Orçamento #{selectedRepair.id.slice(-6)}</h3>
             <button onClick={() => setSelectedRepair(null)} style={{cursor:'pointer', border:'none', background:'none'}}>⬅️ Voltar</button>
          </div>
          <div style={{background: '#f8fafc', padding: '1rem', borderRadius: '8px', marginBottom: '1rem'}}>
            <p><strong>Cliente:</strong> {client.firstName} {client.lastName}</p>
            <p style={{marginTop: '0.5rem'}}><strong>Valor Total do Orçamento:</strong> R$ {total.toFixed(2)}</p>
          </div>
          
          <div style={{padding: '1rem', border: '1px dashed var(--accent-success)', borderRadius: '8px', marginBottom: '1.5rem', background: '#ecfdf5'}}>
            <p style={{color: 'var(--accent-success)', fontWeight: 600}}>ℹ️ Informação: Nenhuma cobrança é feita nesta etapa.</p>
            <p style={{fontSize: '0.85rem', color: 'var(--text-secondary)'}}>O cliente escolherá a forma de pagamento (Pix, Cartão, Dinheiro ou Crédito Interno) somente após a finalização do serviço.</p>
          </div>

          {mensagem && (
            <div style={{padding: '1rem', marginBottom: '1rem', borderRadius: '8px', background: mensagem.includes('✅') ? '#ecfdf5' : '#fef2f2', color: mensagem.includes('✅') ? 'var(--accent-success)' : 'var(--accent-main)', fontWeight: 600}}>
              {mensagem}
            </div>
          )}

          <button className="btn-primary" style={{width: '100%', opacity: loading ? 0.7 : 1}} onClick={handleApprove} disabled={loading}>
            {loading ? 'Aprovando no Servidor...' : 'Transformar em OS (Em Execução)'}
          </button>
        </div>
        
        <div className="glass-card" style={{flex: 1}}>
          <h3 className="section-title">Materiais e Mão de Obra</h3>
          <table className="data-table" style={{boxShadow: 'none'}}>
            <thead><tr><th>Item</th><th>Qtd</th><th>Valor Unit.</th></tr></thead>
            <tbody>
              {(selectedRepair.materiais || []).map((m, i) => (
                <tr key={i}>
                  <td>{m.descricao}</td>
                  <td>{m.quantidade}</td>
                  <td>R$ {m.precoUnitario}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
};

const PrintableOS = ({ os, client, onBack, hideActions }) => {
  const { companyName, companyPhone, companyEmail, clientName, clientPhone, clientEmail } = os.contacts || {};
  const registeredName = [client?.firstName, client?.lastName]
    .map(part => part?.trim())
    .filter(Boolean)
    .join(' ') || client?.nome?.trim() || client?.name?.trim();
  const displayedPhone = clientPhone || client?.phone?.trim() || client?.telefone?.trim();
  const displayedEmail = clientEmail || client?.email?.trim();
  const totalProduto = (os.materiais || []).filter(m => m.tipo !== 'servico').reduce((acc, m) => acc + (m.total || 0), 0);
  const totalServico = (os.materiais || []).filter(m => m.tipo === 'servico').reduce((acc, m) => acc + (m.total || 0), 0);
  const total = totalProduto + totalServico;
  return (
    <div style={{background: '#fff', padding: '2rem', borderRadius: '8px'}}>
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .print-area, .print-area * { visibility: visible; }
          .print-area { position: absolute; left: 0; top: 0; width: 100%; padding: 0 !important; margin: 0 !important; }
          .no-print { display: none !important; }
          .sidebar, .navbar { display: none !important; }
        }
      `}</style>
      {!hideActions && (
        <div className="no-print" style={{marginBottom: '2rem'}}>
          <button onClick={onBack} className="btn-primary" style={{marginRight: '1rem', background: '#94a3b8'}}>⬅️ Voltar</button>
          <button onClick={() => window.print()} className="btn-primary">🖨️ Imprimir OS</button>
        </div>
      )}
      <div className="print-area">
        <header style={{borderBottom: '2px solid #000', paddingBottom: '1rem', overflowWrap: 'anywhere'}}>
          <p style={{margin: '0 0 0.25rem', fontSize: '1.1rem', fontWeight: 700}}>{companyName || 'Oficina Betel'}</p>
          {companyPhone && <p style={{margin: '0.2rem 0'}}><strong>Telefone / WhatsApp da empresa:</strong> {companyPhone}</p>}
          {companyEmail && <p style={{margin: '0.2rem 0'}}><strong>E-mail da empresa:</strong> {companyEmail}</p>}
          <h2 style={{margin: '1rem 0 0'}}>Ordem de Serviço #{(os.id || os._id).slice(-6).toUpperCase()}</h2>
        </header>
        <div style={{display: 'flex', flexWrap: 'wrap', gap: '1rem', justifyContent: 'space-between', margin: '1.5rem 0'}}>
          <div style={{minWidth: 0, overflowWrap: 'anywhere'}}>
            <h4>Dados do Cliente</h4>
            <p style={{margin: '0.2rem 0'}}><strong>Nome:</strong> {clientName || registeredName || 'Não informado'}</p>
            {displayedPhone && <p style={{margin: '0.2rem 0'}}><strong>Telefone:</strong> {displayedPhone}</p>}
            {displayedEmail && <p style={{margin: '0.2rem 0'}}><strong>E-mail:</strong> {displayedEmail}</p>}
            {!displayedPhone && !displayedEmail && <p style={{margin: '0.2rem 0'}}>Contato não cadastrado</p>}
          </div>
          <div style={{textAlign: 'right'}}>
            <h4>Dados da OS</h4>
            <p style={{margin: '0.2rem 0'}}><strong>Status:</strong> {os.status.replace('_', ' ')}</p>
            <p style={{margin: '0.2rem 0'}}><strong>Data:</strong> {new Date().toLocaleDateString()}</p>
          </div>
        </div>
        {os.observacao && (
          <div style={{marginBottom: '2rem'}}>
            <h4>Observação Escrita</h4>
            <div style={{padding: '1rem', border: '1px solid #ccc', borderRadius: '4px', minHeight: '60px'}}>
              {os.observacao}
            </div>
          </div>
        )}
        <h4>Materiais e Mão de Obra</h4>
        <table style={{width: '100%', borderCollapse: 'collapse', marginBottom: '2rem'}}>
          <thead>
            <tr>
              <th style={{border: '1px solid #ccc', padding: '0.5rem', textAlign: 'left'}}>Tipo</th>
              <th style={{border: '1px solid #ccc', padding: '0.5rem', textAlign: 'left'}}>Item</th>
              <th style={{border: '1px solid #ccc', padding: '0.5rem', textAlign: 'center'}}>Qtd</th>
              <th style={{border: '1px solid #ccc', padding: '0.5rem', textAlign: 'right'}}>Valor Unit.</th>
              <th style={{border: '1px solid #ccc', padding: '0.5rem', textAlign: 'right'}}>Total</th>
            </tr>
          </thead>
          <tbody>
            {(os.materiais || []).map((m, i) => (
              <tr key={i}>
                <td style={{border: '1px solid #ccc', padding: '0.5rem'}}>{m.tipo === 'servico' ? 'Mão de Obra' : 'Produto'}</td>
                <td style={{border: '1px solid #ccc', padding: '0.5rem'}}>{m.descricao}</td>
                <td style={{border: '1px solid #ccc', padding: '0.5rem', textAlign: 'center'}}>{m.quantidade}</td>
                <td style={{border: '1px solid #ccc', padding: '0.5rem', textAlign: 'right'}}>R$ {m.precoUnitario}</td>
                <td style={{border: '1px solid #ccc', padding: '0.5rem', textAlign: 'right'}}>R$ {m.total}</td>
              </tr>
            ))}
            {(!os.materiais || os.materiais.length === 0) && (
              <tr><td colSpan="5" style={{border: '1px solid #ccc', padding: '0.5rem', textAlign: 'center'}}>Nenhum material adicionado</td></tr>
            )}
          </tbody>
        </table>
        <div style={{display: 'flex', justifyContent: 'flex-end'}}>
          <div style={{width: '250px'}}>
            <div style={{display: 'flex', justifyContent: 'space-between', marginBottom: '0.2rem'}}>
              <span>Total Produtos:</span><span>R$ {totalProduto.toFixed(2)}</span>
            </div>
            <div style={{display: 'flex', justifyContent: 'space-between', marginBottom: '0.2rem'}}>
              <span>Mão de Obra:</span><span>R$ {totalServico.toFixed(2)}</span>
            </div>
            <div style={{display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #000', paddingTop: '0.5rem', fontWeight: 700, fontSize: '1.2rem'}}>
              <span>Total a Pagar:</span><span>R$ {total.toFixed(2)}</span>
            </div>
          </div>
        </div>
        
        <div style={{marginTop: '6rem', display: 'flex', justifyContent: 'space-around'}}>
          <div style={{textAlign: 'center', width: '250px'}}>
            <div style={{borderTop: '1px solid #000', paddingTop: '0.5rem'}}>Assinatura do Cliente</div>
          </div>
          <div style={{textAlign: 'center', width: '250px'}}>
            <div style={{borderTop: '1px solid #000', paddingTop: '0.5rem'}}>Assinatura da Loja</div>
          </div>
        </div>
      </div>
    </div>
  );
};

const EditorDeOS = ({ repair, fetchRepairs, inventories, onClose }) => {
  const [editingOS, setEditingOS] = useState(repair);
  const [novoMaterial, setNovoMaterial] = useState({ descricao: '', quantidade: 1, precoUnitario: '', tipo: 'produto' });
  const [mensagem, setMensagem] = useState('');
  const [loading, setLoading] = useState(false);

  const handleAddMaterial = () => {
    if (!novoMaterial.descricao || !novoMaterial.precoUnitario) return;
    const material = {
      ...novoMaterial,
      precoUnitario: Number(novoMaterial.precoUnitario),
      quantidade: Number(novoMaterial.quantidade),
      total: Number(novoMaterial.precoUnitario) * Number(novoMaterial.quantidade)
    };
    setEditingOS({
      ...editingOS,
      materiais: [...(editingOS.materiais || []), material]
    });
    setNovoMaterial({ descricao: '', quantidade: 1, precoUnitario: '' });
  };

  const handleRemoveMaterial = (index) => {
    const newMateriais = [...editingOS.materiais];
    newMateriais.splice(index, 1);
    setEditingOS({ ...editingOS, materiais: newMateriais });
  };

  const handleSaveOS = async () => {
    setLoading(true);
    setMensagem('');
    const contacts = normalizeOrderContacts(editingOS.contacts);
    const contactsChanged = editingOS.contacts !== repair.contacts && (contacts || repair.contacts);
    try {
      const { error } = await supabase.from('repairs').update({
        equipmentId: editingOS.equipmentId,
        defeitoInformado: editingOS.defeitoInformado,
        materiais: editingOS.materiais,
        status: editingOS.status,
        observacao: editingOS.observacao,
        ...(contactsChanged ? { contacts } : {}),
      }).eq('id', editingOS.id || editingOS._id);
      if (error) throw error;
      setMensagem('✅ Sucesso! OS atualizada.');
      fetchRepairs();
      setTimeout(() => { onClose(); }, 1500);
    } catch (error) {
      setMensagem(`❌ Não foi possível atualizar a OS. ${error.message || ''}`.trim());
    } finally {
      setLoading(false);
    }
  };

  const totalProduto = (editingOS.materiais || []).filter(m => m.tipo !== 'servico').reduce((acc, m) => acc + (m.total || 0), 0);
  const totalServico = (editingOS.materiais || []).filter(m => m.tipo === 'servico').reduce((acc, m) => acc + (m.total || 0), 0);
  const total = totalProduto + totalServico;
  return (
    <div className="glass-card" style={{maxWidth: '800px', margin: '0 auto'}}>
      <div style={{display:'flex', justifyContent:'space-between'}}>
         <h3 className="section-title">Lançar Serviços / Peças - OS #{editingOS.id.slice(-6)}</h3>
         <button onClick={onClose} style={{cursor:'pointer', border:'none', background:'none'}}>⬅️ Voltar</button>
      </div>
      <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center'}}>
        <div style={{width: '100%'}}>
          <div style={{display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.8rem'}}>
            <div style={{flex: 1}}>
              <label style={{display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.2rem', color: 'var(--text-secondary)'}}>Veículo (Modelo)</label>
              <input type="text" value={editingOS.equipmentId || ''} onChange={e => setEditingOS({...editingOS, equipmentId: e.target.value})} style={{padding: '0.5rem', borderRadius: '6px', border: '1px solid #ccc', width: '100%'}} />
            </div>
            <div style={{width: '120px'}}>
              <label style={{display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.2rem', color: 'var(--text-secondary)'}}>Placa</label>
              <input type="text" value={editingOS.defeitoInformado || ''} onChange={e => setEditingOS({...editingOS, defeitoInformado: e.target.value})} style={{padding: '0.5rem', borderRadius: '6px', border: '1px solid #ccc', width: '100%', textTransform: 'uppercase'}} />
            </div>
          </div>
          <p style={{marginTop: '0.5rem'}}>
            <strong>Observação Escrita:</strong>
          </p>
          <textarea value={editingOS.observacao || ''} onChange={e => setEditingOS({...editingOS, observacao: e.target.value})} rows="3" style={{width: '100%', minWidth: '400px', padding: '0.5rem', borderRadius: '6px', border: '1px solid #ccc', marginTop: '0.2rem'}} placeholder="Anotações extras..."></textarea>
        </div>
        <div>
          <label style={{display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '0.2rem'}}>Status da OS</label>
          <select value={editingOS.status} onChange={e => setEditingOS({...editingOS, status: e.target.value})} style={{padding: '0.5rem', borderRadius: '6px', border: '1px solid #ccc', fontWeight: 600}}>
            <option value="ORCAMENTO">Orçamento</option>
            <option value="AGUARDANDO_APROVACAO">Aguardando Aprovação</option>
            <option value="EM_EXECUCAO">Em Execução</option>
            <option value="FINALIZADO">Finalizado (Sem Pagar)</option>
            <option value="CANCELADO">Cancelado</option>
          </select>
        </div>
      </div>
      
      <OrderContactFields value={editingOS.contacts} onChange={contacts => setEditingOS(form => ({ ...form, contacts }))} />
      <div style={{background: '#f8fafc', padding: '1rem', borderRadius: '8px', margin: '1.5rem 0'}}>
        <h4 style={{marginBottom: '1rem'}}>Adicionar Novo Item</h4>
        <div style={{display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-end'}}>
          <div style={{flex: 2}}>
            <label style={{display:'block', fontSize:'0.8rem', fontWeight:600}}>Item / Serviço</label>
            <input list="inventory-list" value={novoMaterial.descricao} onChange={e => {
              const selected = (inventories || []).find(i => i.descricao === e.target.value);
              if (selected) {
                setNovoMaterial({...novoMaterial, descricao: selected.descricao, precoUnitario: selected.valorVenda, tipo: 'produto'});
              } else {
                setNovoMaterial({...novoMaterial, descricao: e.target.value});
              }
            }} placeholder="Digite Mão de Obra ou selecione..." style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc'}} />
            <datalist id="inventory-list">
              {(inventories || []).map(i => (
                <option key={i.id || i._id} value={i.descricao}>{i.descricao} - R$ {i.valorVenda?.toFixed(2)}</option>
              ))}
            </datalist>
          </div>
          <div style={{flex: 1}}>
            <label style={{display:'block', fontSize:'0.8rem', fontWeight:600}}>Tipo</label>
            <select value={novoMaterial.tipo || 'produto'} onChange={e => setNovoMaterial({...novoMaterial, tipo: e.target.value})} style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc'}}>
              <option value="produto">Peça / Produto</option>
              <option value="servico">Mão de Obra</option>
            </select>
          </div>
          <div style={{flex: 1}}>
            <label style={{display:'block', fontSize:'0.8rem', fontWeight:600}}>Qtd</label>
            <input type="number" value={novoMaterial.quantidade} onChange={e => setNovoMaterial({...novoMaterial, quantidade: e.target.value})} style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc'}} />
          </div>
          <div style={{flex: 1}}>
            <label style={{display:'block', fontSize:'0.8rem', fontWeight:600}}>Valor Unit. (R$)</label>
            <input type="number" value={novoMaterial.precoUnitario} onChange={e => setNovoMaterial({...novoMaterial, precoUnitario: e.target.value})} style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc'}} />
          </div>
          <button type="button" onClick={handleAddMaterial} className="btn-primary" style={{padding: '0.6rem 1rem'}}>+ Add</button>
        </div>
      </div>

      <h4>Itens Lançados</h4>
      <div style={{overflowX: 'auto'}}><table className="data-table">
        <thead><tr><th>Tipo</th><th>Item</th><th>Qtd</th><th>Unit.</th><th>Total</th><th>Ação</th></tr></thead>
        <tbody>
          {(editingOS.materiais || []).map((m, i) => (
            <tr key={i}>
              <td><span style={{padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.8rem', background: m.tipo === 'servico' ? '#e0e7ff' : '#f3f4f6', color: m.tipo === 'servico' ? '#3730a3' : '#374151', fontWeight: 600}}>{m.tipo === 'servico' ? 'Mão de Obra' : 'Produto'}</span></td>
              <td>{m.descricao}</td><td>{m.quantidade}</td><td>R$ {m.precoUnitario}</td><td>R$ {m.total}</td>
              <td><button onClick={() => handleRemoveMaterial(i)} style={{background:'transparent', border:'none', color:'red', cursor:'pointer', fontWeight: 'bold'}}>X</button></td>
            </tr>
          ))}
          {(!editingOS.materiais || editingOS.materiais.length === 0) && <tr><td colSpan="6">Nenhum item lançado.</td></tr>}
        </tbody>
      </table></div>
      
      <div style={{display: 'flex', justifyContent: 'flex-end', marginTop: '1rem'}}>
        <div style={{background: '#f8fafc', padding: '1rem', borderRadius: '8px', minWidth: '280px', border: '1px solid #e2e8f0'}}>
          <div style={{display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem', color: 'var(--text-secondary)'}}>
            <span>Total Peças/Produtos:</span>
            <span>R$ {totalProduto.toFixed(2)}</span>
          </div>
          <div style={{display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem', color: 'var(--text-secondary)'}}>
            <span>Total Mão de Obra:</span>
            <span>R$ {totalServico.toFixed(2)}</span>
          </div>
          <div style={{display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #cbd5e1', paddingTop: '0.5rem', marginTop: '0.5rem'}}>
            <span style={{fontWeight: 700, fontSize: '1.2rem', color: '#0f172a'}}>Total Geral:</span>
            <span style={{fontWeight: 700, fontSize: '1.2rem', color: '#0f172a'}}>R$ {total.toFixed(2)}</span>
          </div>
        </div>
      </div>

      {mensagem && (
        <div style={{padding: '1rem', marginTop: '1rem', borderRadius: '8px', background: mensagem.includes('✅') ? '#ecfdf5' : '#fef2f2', color: mensagem.includes('✅') ? 'var(--accent-success)' : 'var(--accent-main)', fontWeight: 600}}>
          {mensagem}
        </div>
      )}

      <button onClick={handleSaveOS} className="btn-primary" style={{width: '100%', marginTop: '1.5rem'}} disabled={loading}>
        {loading ? 'Salvando...' : 'Salvar Ordem de Serviço'}
      </button>
    </div>
  );
};

const Ordens = ({ clients, repairs, fetchRepairs, businessUnit, inventories, onNavigate, initialOpenOS, onClearInitialOS }) => {
  const [selectedOS, setSelectedOS] = useState(null);
  const [printOS, setPrintOS] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('');
  const [installments, setInstallments] = useState(1);
  const [loading, setLoading] = useState(false);
  const [mensagem, setMensagem] = useState('');
  
  const [showNovaOS, setShowNovaOS] = useState(false);
  const [viewingService, setViewingService] = useState(null);

  const [editingOS, setEditingOS] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    if (initialOpenOS) {
      setPrintOS(initialOpenOS);
      if (onClearInitialOS) onClearInitialOS();
    }
  }, [initialOpenOS, onClearInitialOS]);

  const emExecucao = repairs.filter(r => ['EM_EXECUCAO', 'FINALIZADO', 'CONCLUIDO', 'PAGO', 'AGUARDANDO_APROVACAO'].includes(r.status));
  const getClient = (id) => clients.find(u => u.id === id || u._id === id) || {};

  if (printOS) {
    return <PrintableOS os={printOS} client={getClient(printOS.clientId)} onBack={() => setPrintOS(null)} />;
  }

  const handleCheckout = async () => {
    if (loading || mensagem.startsWith('✅')) return;
    if (!paymentMethod) {
      setMensagem('Selecione uma forma de pagamento.');
      return;
    }
    setLoading(true);
    setMensagem('');
    try {
      const { error } = await supabase.rpc('finalize_repair', {
        repair_id: selectedOS.id || selectedOS._id,
        payment_method: paymentMethod,
        installments: paymentMethod === 'CreditoInterno' ? installments : 1,
      });
      if (error) throw error;
      
      setMensagem('✅ Sucesso! OS Finalizada com sucesso.');
      fetchRepairs();
      setTimeout(() => setSelectedOS(null), 2000);
    } catch (error) {
      setMensagem(`❌ Erro: ${error.message || error.response?.data?.error || 'Não foi possível finalizar a OS.'}`);
    } finally {
      setLoading(false);
    }
  };

  const handleTransform = async (repair) => {
    try {
      const { error } = await supabase.from('repairs').update({ status: 'EM_EXECUCAO' }).eq('id', repair.id || repair._id);
      if (error) throw error;
      fetchRepairs();
    } catch (err) {
      console.error(err);
      alert('Erro ao transformar OS.');
    }
  };

  const handleDeleteOS = async (repair) => {
    if (window.confirm(`Tem certeza que deseja excluir a OS #${repair.id.slice(-6)}?`)) {
      try {
        const { error } = await supabase.from('repairs').delete().eq('id', repair.id || repair._id);
        if (error) throw error;
        fetchRepairs();
      } catch (err) {
        console.error(err);
        alert('Erro ao excluir OS.');
      }
    }
  };

  if (selectedOS) {
    const client = getClient(selectedOS.clientId);
    const total = (selectedOS.materiais || []).reduce((acc, m) => acc + (m.total || 0), 0);

    return (
      <div style={{display: 'flex', gap: '2rem'}}>
        <div className="glass-card" style={{flex: 1}}>
          <div style={{display:'flex', justifyContent:'space-between'}}>
             <h3 className="section-title">Finalizar OS #{selectedOS.id.slice(-6)}</h3>
             <button onClick={() => {setSelectedOS(null); setMensagem('');}} style={{cursor:'pointer', border:'none', background:'none'}}>⬅️ Voltar</button>
          </div>
          <div style={{background: '#f8fafc', padding: '1rem', borderRadius: '8px', marginBottom: '1rem'}}>
            <p><strong>Cliente:</strong> {client.firstName} {client.lastName}</p>
            <p style={{marginTop: '0.5rem', fontSize: '1.2rem'}}><strong>Valor Total:</strong> R$ {total.toFixed(2)}</p>
          </div>
          
          <h4 style={{marginBottom: '0.5rem'}}>Forma de Pagamento</h4>
          <div style={{display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1.5rem'}}>
            <label style={{display:'flex', alignItems:'center', gap:'0.5rem', padding:'0.8rem', border:'1px solid #e2e8f0', borderRadius:'6px', cursor:'pointer', background: paymentMethod === 'Pix' ? '#f1f5f9' : 'transparent'}}>
              <input type="radio" name="payment" value="Pix" onChange={e => setPaymentMethod(e.target.value)} />
              Pix
            </label>
            <label style={{display:'flex', alignItems:'center', gap:'0.5rem', padding:'0.8rem', border:'1px solid #e2e8f0', borderRadius:'6px', cursor:'pointer', background: paymentMethod === 'Cartao' ? '#f1f5f9' : 'transparent'}}>
              <input type="radio" name="payment" value="Cartao" onChange={e => setPaymentMethod(e.target.value)} />
              Cartão de Crédito/Débito
            </label>
            <label style={{display:'flex', alignItems:'center', gap:'0.5rem', padding:'0.8rem', border:'1px solid #e2e8f0', borderRadius:'6px', cursor:'pointer', background: paymentMethod === 'Dinheiro' ? '#f1f5f9' : 'transparent'}}>
              <input type="radio" name="payment" value="Dinheiro" onChange={e => setPaymentMethod(e.target.value)} />
              Dinheiro
            </label>
            <label style={{display:'flex', alignItems:'center', gap:'0.5rem', padding:'0.8rem', border:'1px solid var(--accent-main)', borderRadius:'6px', cursor:'pointer', background: paymentMethod === 'CreditoInterno' ? '#f1f5f9' : 'transparent'}}>
              <input type="radio" name="payment" value="CreditoInterno" onChange={e => setPaymentMethod(e.target.value)} />
              <div style={{flex: 1}}>
                <strong>Crédito Interno</strong>
                <div style={{fontSize: '0.8rem', color: 'var(--text-secondary)'}}>Desconta do limite de crédito da loja. (Limite atual: R$ {client.limiteCredito || 0})</div>
              </div>
            </label>
            {paymentMethod === 'CreditoInterno' && (
              <div style={{padding: '1rem', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0', marginLeft: '2rem'}}>
                <label style={{display: 'block', fontWeight: 600, marginBottom: '0.5rem'}}>Quantidade de Parcelas</label>
                <select value={installments} onChange={e => setInstallments(Number(e.target.value))} style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc'}}>
                  {[...Array(12)].map((_, i) => (
                    <option key={i+1} value={i+1}>{i+1}x de R$ {(total / (i+1)).toFixed(2)}</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {mensagem && (
            <div style={{padding: '1rem', marginBottom: '1rem', borderRadius: '8px', background: mensagem.includes('✅') ? '#ecfdf5' : '#fef2f2', color: mensagem.includes('✅') ? 'var(--accent-success)' : 'var(--accent-main)', fontWeight: 600}}>
              {mensagem}
            </div>
          )}

          <button className="btn-primary" style={{width: '100%', opacity: loading ? 0.7 : 1}} onClick={handleCheckout} disabled={loading || mensagem.startsWith('✅')}>
            {loading ? 'Processando Pagamento...' : 'Receber e Finalizar OS'}
          </button>
        </div>
      </div>
    );
  }

  if (editingOS) {
    return <EditorDeOS repair={editingOS} fetchRepairs={fetchRepairs} inventories={inventories} onClose={() => setEditingOS(null)} />;
  }

  if (showNovaOS) {
    return <NovaOSModal clients={clients} inventories={inventories} businessUnit={businessUnit} fetchRepairs={fetchRepairs} onClose={() => setShowNovaOS(false)} onNavigate={onNavigate} />;
  }

  return (
    <>
      <div style={{display: 'flex', justifyContent: 'space-between', marginBottom: '2rem'}}>
        <h3 className="section-title" style={{margin: 0}}>Ordens de Serviço</h3>
        <button className="btn-primary" onClick={() => setShowNovaOS(true)}>+ Novo Registro</button>
      </div>
      <input 
        type="text" placeholder="🔍 Buscar OS por número, cliente, placa ou veículo..." 
        value={searchTerm}
        onChange={e => setSearchTerm(e.target.value)}
        style={{width: '100%', padding: '0.8rem', borderRadius: '8px', border: '1px solid #e2e8f0', marginBottom: '1rem'}}
      />
      <div style={{overflowX: 'auto'}}><table className="data-table">
        <thead>
          <tr>
            <th>OS #</th>
            <th>Cliente</th>
            <th>Veículo</th>
            <th>Placa</th>
            <th>Serviço</th>
            <th>Valor</th>
            <th>Status</th>
            <th>Ação</th>
          </tr>
        </thead>
        <tbody>
          {emExecucao.filter(r => (r.id || '').toLowerCase().includes(searchTerm.toLowerCase()) || (getClient(r.clientId).firstName || '').toLowerCase().includes(searchTerm.toLowerCase()) || (getClient(r.clientId).lastName || '').toLowerCase().includes(searchTerm.toLowerCase()) || (r.equipmentId || '').toLowerCase().includes(searchTerm.toLowerCase()) || (r.defeitoInformado || '').toLowerCase().includes(searchTerm.toLowerCase()) || (r.servicoSolicitado || '').toLowerCase().includes(searchTerm.toLowerCase())).map(r => {
             const client = getClient(r.clientId);
             const total = (r.materiais || []).reduce((acc, m) => acc + (m.total || 0), 0);
             return (
              <tr key={r.id} onDoubleClick={() => { setSelectedOS(r); setPaymentMethod(r.paymentMethod || ''); }} style={{cursor: 'pointer'}} title="Dê 2 cliques para visualizar e finalizar">
                <td style={{fontWeight: 600}}>{r.id.slice(-6)}</td>
                <td>{client.firstName} {client.lastName}</td>
                <td style={{fontWeight: 500, color: 'var(--text-secondary)'}}>{r.equipmentId || '-'}</td>
                <td style={{fontWeight: 700, textTransform: 'uppercase'}}>{r.defeitoInformado || '-'}</td>
                <td><div style={{maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}} title={r.servicoSolicitado} onClick={(e) => { e.stopPropagation(); setViewingService(r); }}>{r.servicoSolicitado}</div></td>
                <td style={{fontWeight: 600}}>R$ {total.toFixed(2)}</td>
                <td>
                  <span style={{padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.8rem', background: r.status === 'AGUARDANDO_APROVACAO' ? '#fef3c7' : (r.status === 'EM_EXECUCAO' ? '#dbeafe' : '#dcfce7'), color: r.status === 'AGUARDANDO_APROVACAO' ? '#92400e' : (r.status === 'EM_EXECUCAO' ? '#1e40af' : '#16a34a')}}>
                    {r.status === 'AGUARDANDO_APROVACAO' ? 'Aguardando' : (r.status === 'EM_EXECUCAO' ? 'Em Execução' : 'Finalizada')}
                  </span>
                </td>
                <td style={{display: 'flex', gap: '0.4rem', whiteSpace: 'nowrap'}}>
                  <button className="btn-primary" style={{background: '#3b82f6', padding: '0.4rem 0.6rem', fontSize: '1rem'}} onClick={() => setPrintOS(r)} title="Imprimir">🖨️</button>
                  <button className="btn-primary" style={{background: '#f59e0b', padding: '0.4rem 0.6rem', fontSize: '1rem'}} onClick={() => setEditingOS(r)} title="Editar">✏️</button>
                  {r.status === 'AGUARDANDO_APROVACAO' ? (
                    <button className="btn-primary" style={{padding: '0.4rem 0.6rem', fontSize: '1rem', background: '#6366f1'}} onClick={() => handleTransform(r)} title="Transformar em OS">🔄</button>
                  ) : (
                    <button className="btn-primary" style={{padding: '0.4rem 0.6rem', fontSize: '1rem', background: '#10b981'}} onClick={() => { setSelectedOS(r); setPaymentMethod(r.paymentMethod || ''); }} title={r.status === 'EM_EXECUCAO' ? 'Finalizar' : 'Pagamento'}>
                      {r.status === 'EM_EXECUCAO' ? '✅' : '💳'}
                    </button>
                  )}
                  <button className="btn-primary" style={{background: '#22c55e', padding: '0.4rem 0.6rem', fontSize: '1rem'}} onClick={(e) => { e.stopPropagation(); enviarWhatsApp(client, r); }} title="Enviar no WhatsApp">💬</button>
                  <button className="btn-primary" style={{background: '#ef4444', padding: '0.4rem 0.6rem', fontSize: '1rem'}} onClick={(e) => { e.stopPropagation(); handleDeleteOS(r); }} title="Excluir">🗑️</button>
                </td>
              </tr>
             )
          })}
          {emExecucao.length === 0 && <tr><td colSpan={5}>Nenhuma OS em execução no momento.</td></tr>}
        </tbody>
      </table></div>

      {viewingService && (
        <div className="modal-overlay" onClick={() => setViewingService(null)}>
          <div className="glass-card" style={{maxWidth: '500px', width: '90%'}} onClick={e => e.stopPropagation()}>
            <h3 className="section-title">Informações do Serviço</h3>
            <div style={{background: '#f8fafc', padding: '1rem', borderRadius: '8px', marginTop: '1rem'}}>
              <p style={{whiteSpace: 'pre-wrap', lineHeight: '1.5'}}>{viewingService.servicoSolicitado}</p>
            </div>
            <button className="btn-primary" style={{marginTop: '1.5rem', width: '100%'}} onClick={() => setViewingService(null)}>Fechar</button>
          </div>
        </div>
      )}
    </>
  );
};

const Login = ({ onLogin }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [nome, setNome] = useState('');
  const [sobrenome, setSobrenome] = useState('');
  const [isSignUp, setIsSignUp] = useState(false);
  const [isForgotPassword, setIsForgotPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setErro('');
    setSucesso('');
    try {
      if (isForgotPassword) {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin,
        });
        if (error) throw error;
        setSucesso('E-mail de recuperação enviado! Verifique sua caixa de entrada.');
        setIsForgotPassword(false);
      } else if (isSignUp) {
        if (!nome || !sobrenome) {
          setErro('Preencha nome e sobrenome.');
          setLoading(false);
          return;
        }
        const { data, error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;
        
        // Se a confirmação de e-mail estiver desabilitada, data.user estará preenchido
        if (data.user) {
          await supabase.from('users').upsert({
            id: data.user.id,
            firstName: nome,
            lastName: sobrenome,
            email: email,
            roles: 'admin', // Como é a primeira conta, daremos permissão de admin (ou cliente se preferir gerenciar depois)
            department: 'Administrador Geral',
            status: 'ACTIVE'
          });
        }
        setSucesso('Conta criada com sucesso! Você já pode entrar.');
        setIsSignUp(false);
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        
        // Buscar perfil na tabela public.users
        const { data: profile, error: profileErr } = await supabase
          .from('users')
          .select('*')
          .eq('id', data.user.id)
          .single();
          
        if (profileErr && profileErr.code !== 'PGRST116') {
          throw profileErr; // ignora se não encontrar (caso de migração)
        }
        
        const userObj = {
          id: data.user.id,
          firstName: profile?.firstName || 'Admin',
          lastName: profile?.lastName || '',
          roles: profile?.roles || 'admin',
          email: email
        };
        
        localStorage.setItem('userId', data.user.id);
        localStorage.setItem('userName', `${userObj.firstName} ${userObj.lastName}`);
        
        // Registrar Log de Acesso
        try {
          await supabase.from('logs').insert([{
            id: crypto.randomUUID(),
            userId: userObj.id,
            userName: `${userObj.firstName} ${userObj.lastName}`,
            action: 'LOGIN',
            resource: 'Sistema',
            details: `Acesso ao sistema via email e senha. (Usuário: ${userObj.firstName})`,
            businessUnit: 'OFICINA'
          }]);
        } catch (logErr) {
          console.warn('Erro ao registrar log:', logErr);
        }
        
        onLogin(userObj);
      }
    } catch (error) {
      console.error(error);
      if (error.message.includes('Invalid login credentials')) {
        setErro('Credenciais inválidas. Tente novamente.');
      } else if (error.message.includes('User already registered')) {
        setErro('E-mail já está em uso.');
      } else if (error.message.includes('Password should be at least')) {
        setErro('A senha deve ter pelo menos 6 caracteres.');
      } else {
        setErro(error.message || 'Erro de autenticação.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{display: 'flex', height: '100vh', background: '#f8fafc', overflow: 'hidden'}}>
      {/* Lado Esquerdo - Info do Sistema */}
      <div className="hide-on-mobile" style={{
        flex: 1, 
        background: 'linear-gradient(to right, rgba(15, 23, 42, 0.9) 0%, rgba(15, 23, 42, 0.7) 100%), url("https://images.unsplash.com/photo-1619642751034-765dfdf7c58e?q=80&w=1920&auto=format&fit=crop")',
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        color: 'white', 
        display: 'flex', 
        flexDirection: 'column', 
        justifyContent: 'center', 
        padding: '5rem', 
        position: 'relative'
      }}>
        <div style={{maxWidth: '550px', zIndex: 1}}>
          <div style={{margin: '0 0 2.5rem', width: '70px', height: '70px', background: 'rgba(255,255,255,0.1)', backdropFilter: 'blur(10px)', borderRadius: '16px', display: 'flex', justifyContent: 'center', alignItems: 'center', border: '1px solid rgba(255,255,255,0.2)', boxShadow: '0 10px 25px rgba(0,0,0,0.2)'}}>
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"></path>
            </svg>
          </div>
          <h1 style={{fontSize: '3.5rem', fontWeight: 800, marginBottom: '1.5rem', lineHeight: 1.15, color: '#ffffff', letterSpacing: '-1px'}}>
            Gestão Inteligente para sua Oficina.
          </h1>
          <p style={{fontSize: '1.25rem', color: '#cbd5e1', lineHeight: 1.6, fontWeight: 400}}>
            O <strong>OSS Manutenção & Serviços</strong> é o sistema completo para você gerenciar ordens de serviço, clientes, orçamentos, estoque e faturamento em um só lugar.
          </p>
        </div>
      </div>

      {/* Lado Direito - Card de Login */}
      <div style={{flex: 1, display: 'flex', justifyContent: 'center', alignItems: 'center', position: 'relative', overflowY: 'auto', padding: '1rem'}}>
        <div className="glass-card" style={{width: '100%', maxWidth: '400px', padding: '2rem', boxShadow: '0 20px 40px rgba(0,0,0,0.08)', margin: 'auto'}}>
          <div style={{textAlign: 'center', marginBottom: '1.5rem'}}>
            <img src="/logo-oficina.png" alt="Sua Logo" style={{maxHeight: '100px', width: 'auto', marginBottom: '1rem', objectFit: 'contain'}} onError={(e) => e.target.style.display = 'none'} />
            <h2 style={{margin: 0, color: 'var(--text-primary)', fontSize: '1.6rem', fontWeight: 700}}>
              {isForgotPassword ? 'Recuperar Senha' : isSignUp ? 'Criar Nova Conta' : 'Acesse sua Conta'}
            </h2>
            <p style={{color: 'var(--text-secondary)', fontSize: '0.9rem', marginTop: '0.5rem'}}>
              {isForgotPassword ? 'Informe seu e-mail' : isSignUp ? 'Preencha os dados abaixo' : 'Informe suas credenciais para continuar'}
            </p>
          </div>

        <form onSubmit={handleSubmit}>
          {isSignUp && (
            <div style={{display: 'flex', gap: '0.5rem', marginBottom: '0.8rem'}}>
              <div style={{flex: 1}}>
                <label style={{display: 'block', marginBottom: '0.3rem', fontWeight: 600}}>Nome</label>
                <input type="text" value={nome} onChange={e => setNome(e.target.value)} style={{width: '100%', padding: '0.7rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} required />
              </div>
              <div style={{flex: 1}}>
                <label style={{display: 'block', marginBottom: '0.3rem', fontWeight: 600}}>Sobrenome</label>
                <input type="text" value={sobrenome} onChange={e => setSobrenome(e.target.value)} style={{width: '100%', padding: '0.7rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} required />
              </div>
            </div>
          )}
          <div style={{marginBottom: '0.8rem'}}>
            <label style={{display: 'block', marginBottom: '0.3rem', fontWeight: 600}}>E-mail</label>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} style={{width: '100%', padding: '0.7rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} required />
          </div>
          
          {!isForgotPassword && (
            <div style={{marginBottom: '1rem'}}>
              <label style={{display: 'block', marginBottom: '0.3rem', fontWeight: 600}}>Senha</label>
              <div style={{position: 'relative'}}>
                <input type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} style={{width: '100%', padding: '0.7rem', paddingRight: '2.5rem', borderRadius: '8px', border: '1px solid #e2e8f0'}} required />
                <button type="button" onClick={() => setShowPassword(!showPassword)} style={{position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'transparent', border: 'none', cursor: 'pointer', fontSize: '1.2rem', display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
                  {showPassword ? '👁️' : '🙈'}
                </button>
              </div>
            </div>
          )}

          {!isSignUp && !isForgotPassword && (
             <div style={{textAlign: 'right', marginBottom: '1rem', marginTop: '-0.5rem'}}>
               <span style={{fontSize: '0.85rem', color: 'var(--accent-main)', cursor: 'pointer', fontWeight: 600}} onClick={() => { setIsForgotPassword(true); setErro(''); setSucesso(''); }}>Esqueci minha senha</span>
             </div>
          )}

          {erro && <div style={{padding: '0.8rem', marginBottom: '1rem', background: '#fef2f2', color: 'var(--accent-main)', borderRadius: '6px', fontSize: '0.85rem', textAlign: 'center'}}>{erro}</div>}
          {sucesso && <div style={{padding: '0.8rem', marginBottom: '1rem', background: '#ecfdf5', color: '#16a34a', borderRadius: '6px', fontSize: '0.85rem', textAlign: 'center'}}>{sucesso}</div>}
          
          <button type="submit" className="btn-primary" style={{width: '100%', padding: '1rem'}} disabled={loading}>
            {loading ? 'Aguarde...' : (isForgotPassword ? 'Recuperar Senha' : isSignUp ? 'Criar Conta' : 'Entrar no Sistema')}
          </button>
        </form>

        <div style={{marginTop: '1.5rem', textAlign: 'center', fontSize: '0.9rem', color: 'var(--text-secondary)'}}>
          {isForgotPassword ? (
            <>Lembrou a senha? <span style={{color: 'var(--accent-main)', cursor: 'pointer', fontWeight: 600}} onClick={() => { setIsForgotPassword(false); setErro(''); setSucesso(''); }}>Faça login</span></>
          ) : isSignUp ? (
            <>Já tem uma conta? <span style={{color: 'var(--accent-main)', cursor: 'pointer', fontWeight: 600}} onClick={() => { setIsSignUp(false); setErro(''); setSucesso(''); }}>Faça login</span></>
          ) : (
            <>Novo na plataforma? <span style={{color: 'var(--accent-main)', cursor: 'pointer', fontWeight: 600}} onClick={() => { setIsSignUp(true); setErro(''); setSucesso(''); }}>Criar uma conta</span></>
          )}
        </div>

      </div>
      </div>
    </div>
  );
};

const Estoque = ({ inventories, fetchInventories, businessUnit }) => {
  const [novoItem, setNovoItem] = useState({ descricao: '', categoria: 'PEÇA', valorVenda: '', quantidade: 1 });
  const [loading, setLoading] = useState(false);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!novoItem.descricao || !novoItem.valorVenda) return;
    setLoading(true);
    try {
      const { error } = await supabase.from('inventories').insert([{
        id: crypto.randomUUID(),
        descricao: novoItem.descricao,
        categoria: novoItem.categoria,
        valorVenda: Number(novoItem.valorVenda),
        quantidade: Number(novoItem.quantidade),
        businessUnit
      }]);
      if (error) throw error;
      fetchInventories();
      setNovoItem({ descricao: '', categoria: 'PEÇA', valorVenda: '', quantidade: 1 });
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id) => {
    if(!window.confirm('Excluir este item?')) return;
    try {
      await supabase.from('inventories').delete().eq('id', id);
      fetchInventories();
    } catch (e) {
      console.error(e);
    }
  };

  return (
    <div>
      <div className="glass-card" style={{marginBottom: '2rem'}}>
        <h3 className="section-title">Cadastrar Peça ou Serviço</h3>
        <form onSubmit={handleCreate} style={{display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-end'}}>
          <div style={{flex: 1}}>
            <label style={{display: 'block', fontSize: '0.8rem', fontWeight: 600}}>Categoria</label>
            <select value={novoItem.categoria} onChange={e => setNovoItem({...novoItem, categoria: e.target.value})} style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc'}}>
              <option value="PEÇA">Peça / Material</option>
              <option value="SERVIÇO">Serviço / Mão de Obra</option>
            </select>
          </div>
          <div style={{flex: 3}}>
            <label style={{display: 'block', fontSize: '0.8rem', fontWeight: 600}}>Descrição</label>
            <input type="text" value={novoItem.descricao} onChange={e => setNovoItem({...novoItem, descricao: e.target.value})} style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc'}} required />
          </div>
          <div style={{flex: 1}}>
            <label style={{display: 'block', fontSize: '0.8rem', fontWeight: 600}}>Qtd. Inicial (Estoque)</label>
            <input type="number" value={novoItem.quantidade} onChange={e => setNovoItem({...novoItem, quantidade: e.target.value})} style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc'}} required />
          </div>
          <div style={{flex: 1}}>
            <label style={{display: 'block', fontSize: '0.8rem', fontWeight: 600}}>Valor de Venda (R$)</label>
            <input type="number" step="0.01" value={novoItem.valorVenda} onChange={e => setNovoItem({...novoItem, valorVenda: e.target.value})} style={{width: '100%', padding: '0.6rem', borderRadius: '6px', border: '1px solid #ccc'}} required />
          </div>
          <button type="submit" className="btn-primary" disabled={loading} style={{padding: '0.6rem 1.5rem'}}>{loading ? '...' : 'Salvar'}</button>
        </form>
      </div>

      <div className="glass-card">
        <h3 className="section-title">Catálogo de Serviços e Peças</h3>
        <div style={{overflowX: 'auto'}}><table className="data-table">
          <thead>
            <tr>
              <th>Descrição</th>
              <th>Categoria</th>
              <th>Em Estoque</th>
              <th>Valor Unit. (R$)</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            {inventories.map(item => (
              <tr key={item.id}>
                <td>{item.descricao}</td>
                <td><span style={{padding: '3px 8px', borderRadius: '12px', fontSize: '0.75rem', fontWeight: 'bold', background: item.categoria === 'SERVIÇO' ? '#e0e7ff' : '#dcfce7', color: item.categoria === 'SERVIÇO' ? '#4f46e5' : '#16a34a'}}>{item.categoria}</span></td>
                <td>{item.categoria === 'SERVIÇO' ? '-' : item.quantidade}</td>
                <td>R$ {item.valorVenda?.toFixed(2)}</td>
                <td>
                  <button className="btn-primary" style={{background: '#ef4444', padding: '0.4rem 0.8rem'}} onClick={() => handleDelete(item.id)}>Excluir</button>
                </td>
              </tr>
            ))}
            {inventories.length === 0 && <tr><td colSpan={5}>Nenhum item cadastrado no momento.</td></tr>}
          </tbody>
        </table></div>
      </div>
    </div>
  );
};

function Configuracoes({ businessUnit }) {
  const [activeTab, setActiveTab] = useState('usuarios');
  const [users, setUsers] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showUserModal, setShowUserModal] = useState(false);
  const [newUser, setNewUser] = useState({ firstName: '', lastName: '', email: '', phone: '', password: '', department: 'Mecânico', roles: 'user', businessUnit: 'AMBOS' });

  const [wpStatus, setWpStatus] = useState('disconnected');
  const [wpQr, setWpQr] = useState('');
  const [wpLoading, setWpLoading] = useState(false);
  const { url, instance, apikey } = getEvolutionAPI();

  const fetchWpStatus = async () => {
    if (!url || !instance || !apikey) return;
    setWpLoading(true);
    try {
      const res = await fetch(`${url}/instance/connectionState/${instance}`, {
        headers: { 'apikey': apikey }
      });
      const data = await res.json();
      setWpStatus(data?.instance?.state || 'disconnected');
      if (data?.instance?.state !== 'open') {
        fetchWpQr();
      }
    } catch (e) {
      console.error('Erro Wp', e);
    }
    setWpLoading(false);
  };

  const fetchWpQr = async () => {
    if (!url || !instance || !apikey) return;
    try {
      const res = await fetch(`${url}/instance/connect/${instance}`, {
        headers: { 'apikey': apikey }
      });
      const data = await res.json();
      if (data.base64) setWpQr(data.base64);
    } catch (e) {
      console.error('Erro QR', e);
    }
  };

  const handleWpDisconnect = async () => {
    if (!window.confirm('Desconectar o WhatsApp?')) return;
    if (!url || !instance || !apikey) return;
    try {
      if (wpStatus === 'open') {
        await fetch(`${url}/instance/logout/${instance}`, {
          method: 'DELETE',
          headers: { 'apikey': apikey }
        });
      }
      setWpStatus('disconnected');
      setWpQr('');
      fetchWpStatus();
    } catch(e) {}
  };

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const res = await supabase.from('users').select('*');
      setUsers(res.data?.data?.map(u => ({ id: u.id, ...u.attributes })) || []);
    } catch (e) {
      console.error(e);
    }
    setLoading(false);
  };

  const fetchLogs = async () => {
    setLoading(true);
    try {
      const res = await supabase.from('logs').select('*, users("firstName", "lastName")').order('createdAt', { ascending: false }).limit(100);
      setLogs(res.data || []);
    } catch (e) {
      console.error(e);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (activeTab === 'usuarios') fetchUsers();
    if (activeTab === 'logs') fetchLogs();
    if (activeTab === 'whatsapp') fetchWpStatus();
  }, [activeTab, businessUnit]);

  const handleCreateUser = async (e) => {
    e.preventDefault();
    try {
      await supabase.from('users').insert([newUser]);
      setShowUserModal(false);
      fetchUsers();
    } catch (e) {
      alert('Erro ao criar usuário');
    }
  };

  return (
    <div style={{ padding: '2rem', display: 'flex', gap: '2rem' }}>
      <div style={{ width: '250px', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <button className="btn" style={{ textAlign: 'left', padding: '1rem', background: activeTab === 'usuarios' ? 'var(--accent-main)' : '#fff', color: activeTab === 'usuarios' ? '#fff' : '#333' }} onClick={() => setActiveTab('usuarios')}>
          👥 Gestão de Usuários
        </button>
        <button className="btn" style={{ textAlign: 'left', padding: '1rem', background: activeTab === 'logs' ? 'var(--accent-main)' : '#fff', color: activeTab === 'logs' ? '#fff' : '#333' }} onClick={() => setActiveTab('logs')}>
          🛡️ Logs de Auditoria
        </button>
        <button className="btn" style={{ textAlign: 'left', padding: '1rem', background: activeTab === 'whatsapp' ? 'var(--accent-main)' : '#fff', color: activeTab === 'whatsapp' ? '#fff' : '#333' }} onClick={() => setActiveTab('whatsapp')}>
          💬 Conexão WhatsApp
        </button>
      </div>

      <div style={{ flex: 1, background: '#fff', borderRadius: '12px', padding: '2rem', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)' }}>
        {activeTab === 'usuarios' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1.5rem' }}>
              <h2>Usuários e Departamentos</h2>
              <button className="btn btn-primary" onClick={() => setShowUserModal(true)}>+ Novo Usuário</button>
            </div>
            
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Nome</th>
                    <th>Email</th>
                    <th>Departamento</th>
                    <th>Acesso</th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map(u => (
                    <tr key={u.id}>
                      <td>{u.firstName} {u.lastName}</td>
                      <td>{u.email}</td>
                      <td><span className="status-badge" style={{background: '#e0e7ff', color: '#4338ca'}}>{u.department || 'N/A'}</span></td>
                      <td>{u.roles}</td>
                      <td>
                        <button className="btn" style={{padding: '0.3rem 0.6rem', fontSize: '0.8rem'}} onClick={async () => {
                           if(window.confirm('Excluir usuário?')) {
                              await supabase.from('users').delete().eq('id', u.id);
                              fetchUsers();
                           }
                        }}>🗑️</button>
                      </td>
                    </tr>
                  ))}
                  {users.length === 0 && !loading && <tr><td colSpan={5} style={{textAlign:'center'}}>Nenhum usuário encontrado</td></tr>}
                  {loading && <tr><td colSpan={5} style={{textAlign:'center'}}>Carregando...</td></tr>}
                </tbody>
              </table>

            </div>

            {showUserModal && (
              <div className="modal-overlay" style={{position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000}}>
                <div className="modal-content" style={{background: '#fff', padding: '2rem', borderRadius: '12px', width: '100%', maxWidth: '500px'}}>
                  <h2>Criar Novo Usuário</h2>
                  <form onSubmit={handleCreateUser} style={{display: 'flex', flexDirection: 'column', gap: '1rem'}}>
                    <div className="form-row">
                       <input className="input-field" placeholder="Nome" required onChange={e => setNewUser({...newUser, firstName: e.target.value})} />
                       <input className="input-field" placeholder="Sobrenome" required onChange={e => setNewUser({...newUser, lastName: e.target.value})} />
                    </div>
                    <input className="input-field" type="email" placeholder="Email" required onChange={e => setNewUser({...newUser, email: e.target.value})} />
                    <input className="input-field" placeholder="Telefone" onChange={e => setNewUser({...newUser, phone: e.target.value})} />
                    <input className="input-field" type="password" placeholder="Senha (min 5)" required minLength={5} onChange={e => setNewUser({...newUser, password: e.target.value})} />
                    
                    <label>Departamento</label>
                    <select className="input-field" value={newUser.department} onChange={e => setNewUser({...newUser, department: e.target.value})}>
                      <option value="Cliente">Cliente</option>
                      <option value="Mecânico">Mecânico</option>
                      <option value="Financeiro">Financeiro</option>
                      <option value="Escritório">Escritório</option>
                      <option value="Gerente de Oficina">Gerente de Oficina</option>
                      <option value="Administrador Geral">Administrador Geral</option>
                    </select>

                    <label>Nível de Acesso (Role)</label>
                    <select className="input-field" value={newUser.roles} onChange={e => setNewUser({...newUser, roles: e.target.value})}>
                      <option value="user">Usuário Básico</option>
                      <option value="admin">Admin</option>
                    </select>

                    <div className="form-row" style={{marginTop: '1rem'}}>
                      <button type="submit" className="btn btn-primary" style={{flex: 1}}>Salvar</button>
                      <button type="button" className="btn" style={{flex: 1}} onClick={() => setShowUserModal(false)}>Cancelar</button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'logs' && (
          <div>
            <h2>Logs de Auditoria do Sistema</h2>
            <p style={{color: 'var(--text-secondary)', marginBottom: '1.5rem'}}>Rastreio de todas as ações importantes no sistema.</p>
            <div className="table-container" style={{maxHeight: '600px', overflowY: 'auto'}}>
              <div style={{overflowX: 'auto'}}><table className="data-table">
                <thead style={{position: 'sticky', top: 0, background: '#f8fafc'}}>
                  <tr>
                    <th>Data/Hora</th>
                    <th>Usuário</th>
                    <th>Ação</th>
                    <th>Recurso</th>
                    <th>Detalhes</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map(log => (
                    <tr key={log.id}>
                      <td>{new Date(log.createdAt).toLocaleString()}</td>
                      <td style={{fontWeight: 500}}>
                        {log.users ? `${log.users.firstName} ${log.users.lastName}` : (log.userName || (log.details?.includes('Usuário: ') ? log.details.split('Usuário: ')[1].replace(')', '') : 'Desconhecido'))}
                      </td>
                      <td>
                         <span className="status-badge" style={{background: log.action === 'DELETE' ? '#fee2e2' : log.action === 'CREATE' ? '#dcfce7' : '#e0e7ff', color: log.action === 'DELETE' ? '#991b1b' : log.action === 'CREATE' ? '#166534' : '#3730a3'}}>{log.action}</span>
                      </td>
                      <td>{log.resource}</td>
                      <td style={{maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}} title={log.details}>{log.details}</td>
                    </tr>
                  ))}
                  {logs.length === 0 && !loading && <tr><td colSpan={5} style={{textAlign:'center'}}>Nenhum log registrado ainda</td></tr>}
                  {loading && <tr><td colSpan={5} style={{textAlign:'center'}}>Carregando logs...</td></tr>}
                </tbody>
              </table></div>
            </div>
          </div>
        )}

        {activeTab === 'whatsapp' && (
          <div>
            <h2>Conexão WhatsApp (Evolution API)</h2>
            <p style={{color: 'var(--text-secondary)', marginBottom: '1.5rem'}}>
              Gerencie a conexão do número oficial de envio de relatórios e mensagens.
            </p>
            
            <div style={{background: '#f8fafc', padding: '2rem', borderRadius: '12px', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem'}}>
              {wpLoading ? (
                <div style={{padding: '2rem'}}>Carregando status...</div>
              ) : wpStatus === 'open' ? (
                <>
                  <div style={{width: '80px', height: '80px', background: '#dcfce7', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2.5rem'}}>✅</div>
                  <h3 style={{color: '#166534', margin: 0}}>WhatsApp Conectado!</h3>
                  <p style={{textAlign: 'center', color: 'var(--text-secondary)'}}>O sistema está pronto para enviar mensagens automáticas.</p>
                  <button className="btn-primary" style={{background: '#ef4444', marginTop: '1rem'}} onClick={handleWpDisconnect}>Desconectar</button>
                </>
              ) : wpQr ? (
                <>
                  <h3>Escaneie o QR Code</h3>
                  <p style={{textAlign: 'center', color: 'var(--text-secondary)'}}>Abra o WhatsApp no celular oficial, vá em "Aparelhos Conectados" e aponte a câmera para o código abaixo.</p>
                  <div style={{background: '#fff', padding: '1rem', borderRadius: '8px', border: '1px solid #e2e8f0'}}>
                    <img src={wpQr} alt="QR Code WhatsApp" style={{width: '250px', height: '250px'}} />
                  </div>
                  <button className="btn" onClick={fetchWpStatus} style={{marginTop: '1rem'}}>Atualizar Status</button>
                </>
              ) : (
                <>
                  <div style={{width: '80px', height: '80px', background: '#fee2e2', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2.5rem'}}>❌</div>
                  <h3 style={{color: '#991b1b', margin: 0}}>WhatsApp Desconectado</h3>
                  <button className="btn-primary" onClick={fetchWpStatus} style={{marginTop: '1rem'}}>Conectar Agora</button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function App() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [globalOpenOS, setGlobalOpenOS] = useState(null);
  const [businessUnit, setBusinessUnit] = useState(localStorage.getItem('unit') === 'ELEVADORES' ? 'ELEVADORES' : 'OFICINA');
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loadedFor, setLoadedFor] = useState('');
  const request = React.useRef(0);
  const scope = user ? user.id + ':' + businessUnit : '';
  
  const [usersList, setUsersList] = useState([]);
  const [clientsList, setClientsList] = useState([]);
  const [repairsList, setRepairsList] = useState([]);
  const [inventoriesList, setInventoriesList] = useState([]);

  const [toast, setToast] = useState(null);

  useEffect(() => {
    const handleToast = (e) => {
      setToast(e.detail);
      setTimeout(() => setToast(null), 4000);
    };
    window.addEventListener('toast', handleToast);
    return () => window.removeEventListener('toast', handleToast);
  }, []);

  useEffect(() => {
    localStorage.setItem('unit', businessUnit);
    if (user) fetchData();
    return () => { request.current++; };
  }, [businessUnit, user?.id]);

  useEffect(() => {
    localStorage.removeItem('token');
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!session) {
        request.current++;
        setUser(null);
        setLoadedFor('');
        setLoadError('');
        setGlobalOpenOS(null);
        setActiveTab('dashboard');
        localStorage.removeItem('userId');
        localStorage.removeItem('userName');
      } else if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        const id = session.user.id;
        const name = localStorage.getItem('userId') === id && localStorage.getItem('userName');
        localStorage.setItem('userId', id);
        localStorage.setItem('userName', name || session.user.email || 'Usuário');
        setUser(previous => previous?.id === id ? previous : { id, firstName: name || session.user.email });
      }
      setAuthReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);

  const fetchData = async () => {
    const current = ++request.current;
    setLoadError('');
    try {
      const { data, error } = await supabase.auth.getSession();
      if (current !== request.current) return;
      if (error || !data.session || data.session.user.id !== user.id) {
        setLoadError('Não foi possível confirmar sua sessão. Entre novamente.');
        return;
      }
      const [uRes, cRes, rRes, iRes] = await Promise.all([
        supabase.from('users').select('*'),
        supabase.from('clients').select('*').eq('businessUnit', businessUnit),
        supabase.from('repairs').select('*').eq('businessUnit', businessUnit),
        supabase.from('inventories').select('*').eq('businessUnit', businessUnit)
      ]);
      
      if (current !== request.current) return;
      const failed = [uRes, cRes, rRes, iRes].find(result => result.error);
      if (failed) throw failed.error;
      setUsersList(uRes.data);
      setClientsList(cRes.data);
      setRepairsList(rRes.data);
      setInventoriesList(iRes.data);
      setLoadedFor(scope);
    } catch (e) {
      if (current !== request.current) return;
      setLoadError('Não foi possível carregar os dados. Verifique a conexão ou entre novamente.');
      console.error('Erro ao buscar dados:', e);
    }
  };

  if (!authReady) return <p role="status">Verificando sessão…</p>;
  if (!user) return <Login onLogin={profile => setUser(previous => previous?.id === profile.id ? profile : previous)} />;

  const renderContent = () => {
    switch(activeTab) {
      case 'dashboard': return <Dashboard businessUnit={businessUnit} users={usersList} clients={clientsList} repairs={repairsList} onNavigate={setActiveTab} onOpenOS={(os) => { setGlobalOpenOS(os); setActiveTab('ordens'); }} />;
      case 'clientes': return <Clientes clients={clientsList} fetchClients={fetchData} />;
      case 'ordens': return <Ordens clients={clientsList} repairs={repairsList} fetchRepairs={fetchData} businessUnit={businessUnit} inventories={inventoriesList} onNavigate={setActiveTab} initialOpenOS={globalOpenOS} onClearInitialOS={() => setGlobalOpenOS(null)} />;
      case 'orcamentos': return <OrcamentoToOS clients={clientsList} repairs={repairsList} fetchRepairs={fetchData} inventories={inventoriesList} onNavigate={setActiveTab} />;
      case 'estoque': return <Estoque inventories={inventoriesList} fetchInventories={fetchData} businessUnit={businessUnit} />;
      case 'financeiro': return <Finance key={businessUnit} unit={businessUnit} />;
      case 'configuracoes': return <Configuracoes businessUnit={businessUnit} />;
      default: return <div style={{padding: '2rem'}}>Em construção...</div>;
    }
  }

  const navItems = [
    { id: 'dashboard', label: 'Visão Geral', icon: '📊' },
    { id: 'clientes', label: 'Clientes & Crédito', icon: '👥' },
    { id: 'orcamentos', label: 'Orçamentos', icon: '📝' },
    { id: 'ordens', label: 'Ordens de Serviço', icon: '🔧' },
    { id: 'estoque', label: 'Estoque & Serviços', icon: '📦' },
    { id: 'faturamento', label: 'Faturamento', icon: '💰' },
    { id: 'financeiro', label: 'Financeiro', icon: '💰' },
    { id: 'configuracoes', label: 'Configurações', icon: '⚙️' },
  ];

  return (
    <div className="app-container">
      <div className={`sidebar-overlay ${isSidebarOpen ? 'open' : ''}`} onClick={() => setIsSidebarOpen(false)}></div>
      <aside className={`sidebar ${isSidebarOpen ? 'open' : ''}`} style={{display: 'flex', flexDirection: 'column'}}>
        <div className="brand" style={{flexDirection: 'column', alignItems: 'stretch', paddingBottom: '1.5rem', borderBottom: '1px solid #e2e8f0', marginBottom: '1.5rem'}}>
          <img src="/logo-oficina.png" alt="Logo" style={{width: '100%', maxWidth: '240px', margin: '0 auto 1.5rem auto', objectFit: 'contain'}} onError={(e) => { e.target.style.display = 'none'; }} />
          
          <div className="unit-selector" style={{display: 'flex', gap: '0.5rem', width: '100%', background: '#f1f5f9', padding: '0.5rem', borderRadius: '10px'}}>
            <button style={{flex: 1, padding: '0.8rem 0.5rem', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, background: businessUnit === 'OFICINA' ? 'var(--accent-main)' : 'transparent', color: businessUnit === 'OFICINA' ? 'white' : 'var(--text-secondary)'}} onClick={() => setBusinessUnit('OFICINA')}>🚗 Oficina</button>
            <button style={{flex: 1, padding: '0.8rem 0.5rem', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, background: businessUnit === 'ELEVADORES' ? 'var(--accent-main)' : 'transparent', color: businessUnit === 'ELEVADORES' ? 'white' : 'var(--text-secondary)'}} onClick={() => setBusinessUnit('ELEVADORES')}>🏢 Elevadores</button>
          </div>
        </div>

        <nav className="nav-menu" style={{flex: 1}}>
          {navItems.map(item => (
            <div key={item.id} className={`nav-item ${activeTab === item.id ? 'active' : ''}`} onClick={() => { setActiveTab(item.id); setIsSidebarOpen(false); }}>
              <span style={{marginRight: '10px'}}>{item.icon}</span>{item.label}
            </div>
          ))}
        </nav>
        
        <div style={{marginTop: 'auto', paddingTop: '2rem'}}>
          <div className="user-profile" style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '1rem', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0'}}>
            <div style={{fontWeight: 600, fontSize: '0.95rem', color: 'var(--text-primary)'}}>{user?.firstName || 'Admin'}</div>
            <a href="#" onClick={async (e) => {
              e.preventDefault();
              const { error } = await supabase.auth.signOut({ scope: 'local' });
              if (error) showToast('Não foi possível sair. Tente novamente.', 'error');
            }} style={{fontSize: '0.85rem', color: 'var(--accent-main)', fontWeight: 600, textDecoration: 'none'}}>Sair</a>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="header" style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem'}}>
          <div style={{display: 'flex', alignItems: 'center', gap: '1rem', flex: 1}}>
            <button className="hamburger-btn" onClick={() => setIsSidebarOpen(true)}>☰</button>
            <h2 style={{fontSize: '1.5rem', margin: 0}}>{navItems.find(i => i.id === activeTab)?.label}</h2>
          </div>
        </header>
        {loadError && <div role="alert">{loadError} <button className="btn" onClick={fetchData}>Tentar novamente</button></div>}
        {loadedFor === scope ? renderContent() : !loadError && <p role="status">Carregando dados…</p>}
      </main>

      {toast && (
        <div style={{
          position: 'fixed',
          bottom: '20px',
          right: '20px',
          background: toast.type === 'error' ? '#fee2e2' : '#dcfce7',
          color: toast.type === 'error' ? '#991b1b' : '#166534',
          padding: '1rem 1.5rem',
          borderRadius: '8px',
          boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)',
          display: 'flex',
          alignItems: 'center',
          gap: '0.75rem',
          zIndex: 9999,
          animation: 'slideIn 0.3s ease-out'
        }}>
          <span style={{fontSize: '1.25rem'}}>{toast.type === 'error' ? '❌' : '✅'}</span>
          <span style={{fontWeight: 500}}>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default App;
