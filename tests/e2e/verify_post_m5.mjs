import { createClient } from '../../node_modules/@supabase/supabase-js/dist/index.mjs';
import crypto from 'node:crypto';

const API_URL = 'http://127.0.0.1:54421';
const ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const JWT_SECRET = 'super-secret-jwt-token-with-at-least-32-characters-long';

function makeAuthJwt() {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      aud: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 3600,
      sub: '00000000-0000-4000-a000-000000000001',
      email: 'staff01@nordikos-synthetic.test',
      role: 'authenticated',
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

const anonClient = createClient(API_URL, ANON_KEY);
const authToken = makeAuthJwt();
const authClient = createClient(API_URL, ANON_KEY, {
  global: { headers: { Authorization: `Bearer ${authToken}` } },
});

const createdIds = {
  clientId: null,
  requestId: null,
  orderIdFromAccept: null,
  orderIdFromPos: null,
};

function assertError(res, label) {
  if (!res.error) {
    throw new Error(`FALLO SEGURIDAD: ${label} debía fallar para anon, pero respondió OK: ${JSON.stringify(res.data)}`);
  }
  return { code: res.error.code, message: res.error.message };
}

async function run() {
  const report = { realtimeEvents: [] };

  // 1. Suscribir canal Realtime como authenticated en order_requests y orders
  authClient.realtime.setAuth(authToken);
  const channel = authClient.channel('verify-post-m5-' + Date.now());
  channel
    .on('postgres_changes', { event: '*', schema: 'public', table: 'order_requests' }, (payload) => {
      report.realtimeEvents.push({ table: 'order_requests', eventType: payload.eventType, id: payload.new?.id });
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, (payload) => {
      report.realtimeEvents.push({ table: 'orders', eventType: payload.eventType, id: payload.new?.id });
    });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timeout esperando suscripción Realtime')), 8000);
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        clearTimeout(timer);
        // Dar margen de 4s para convergencia del slot WAL de Realtime tras arranques en frío
        setTimeout(resolve, 4000);
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        clearTimeout(timer);
        reject(new Error(`Error de suscripción Realtime: ${status}`));
      }
    });
  });

  try {
    // 2. Verificar bloqueos directos para anon vía PostgREST HTTP
    const anonBlocks = {};
    anonBlocks.clientesSelect = assertError(
      await anonClient.from('clientes').select('id').limit(1),
      'SELECT directo public.clientes'
    );
    anonBlocks.clientesInsert = assertError(
      await anonClient.from('clientes').insert({ nombre: 'Anon Direct', telefono: '9510008888' }).select(),
      'INSERT directo public.clientes'
    );
    anonBlocks.orderRequestsSelect = assertError(
      await anonClient.from('order_requests').select('id').limit(1),
      'SELECT directo public.order_requests'
    );
    anonBlocks.orderRequestsInsert = assertError(
      await anonClient.from('order_requests').insert({ total: 10, tipo_servicio_id: 2, estado: 'pending' }).select(),
      'INSERT directo public.order_requests'
    );
    anonBlocks.orderRequestItemsInsert = assertError(
      await anonClient.from('order_request_items').insert({ request_id: 1, nombre_producto: 'X', cantidad: 1, precio_unitario: 1, total: 1 }).select(),
      'INSERT directo public.order_request_items'
    );
    anonBlocks.orderRequestItemModsInsert = assertError(
      await anonClient.from('order_request_item_modificadores').insert({ request_item_id: 1, nombre_modificador: 'X', cantidad: 1, precio_unitario: 1 }).select(),
      'INSERT directo public.order_request_item_modificadores'
    );
    anonBlocks.ordersSelect = assertError(
      await anonClient.from('orders').select('id').limit(1),
      'SELECT directo public.orders'
    );
    anonBlocks.ordersInsert = assertError(
      await anonClient.from('orders').insert({ total: 1, metodo_pago_id: 4, tipo_servicio_id: 1 }).select(),
      'INSERT directo public.orders'
    );
    anonBlocks.productosDelete = assertError(
      await anonClient.from('productos').delete().eq('id', 101),
      'DELETE directo public.productos'
    );
    report.anonBlocks = anonBlocks;

    // 3. Flujo público /menu (lectura de catálogo + create_public_order_request_v1 con modificador)
    const { data: prods, error: prodsErr } = await anonClient
      .from('productos')
      .select('id, nombre, visible, producto_variantes(id), producto_fotos(id), producto_modificadores(modificador_id, modificadores(id, nombre, modificador_categorias(id, nombre)))');
    if (prodsErr) throw prodsErr;
    if (prods.some((p) => p.id === 104 || p.visible === false)) {
      throw new Error('FALLO: producto oculto (visible=false) devuelto a anon');
    }

    const synthPhone = '951888' + String(Date.now()).slice(-4);
    const { data: rpcReq, error: rpcReqErr } = await anonClient.rpc('create_public_order_request_v1', {
      p_client_info: {
        nombre: 'Prueba E2E M5',
        telefono: synthPhone,
        email: 'e2e-m5@nordikos-synthetic.test',
        direccion: 'Calle Prueba M5 #1',
      },
      p_tipo_servicio_id: 3,
      p_numero_mesa: null,
      p_direccion_entrega: 'Calle Prueba M5 #1',
      p_referencias: 'Portón negro',
      p_nota_general: 'Prueba punta a punta post-M5',
      p_metodo_pago_id: 4,
      p_location: { latitude: 17.0654, longitude: -96.7236, accuracy: 12 },
      p_items: [
        {
          producto_id: 101,
          cantidad: 1,
          modificadores: [{ modificador_id: 3, nombre_modificador: 'Carne extra', cantidad: 1 }],
        },
        {
          producto_id: 105,
          variante_id: 202,
          cantidad: 1,
        },
      ],
    });
    if (rpcReqErr || rpcReq?.status !== 'success' || !/^REQ-\d{8}-\d{3,}$/.test(rpcReq?.request_code || '')) {
      throw rpcReqErr || new Error('RPC create_public_order_request_v1 falló post-M5: ' + JSON.stringify(rpcReq));
    }
    createdIds.requestId = rpcReq.request_id;
    report.publicRpc = {
      visibleProductsCount: prods.length,
      rpcResponse: rpcReq,
    };

    // 4. POS autenticado: lectura y actualización de clientes y order_requests*, accept_order_request, orders_create_v1, update orders
    const { data: reqDetail, error: reqReadErr } = await authClient
      .from('order_requests')
      .select('id, cliente_id, request_code, nota_general, order_request_items(id, nombre_producto, order_request_item_modificadores(id, modificador_id, nombre_modificador, precio_unitario))')
      .eq('id', rpcReq.request_id)
      .single();
    if (reqReadErr || !reqDetail) throw reqReadErr || new Error('POS no pudo leer order_requests');
    createdIds.clientId = reqDetail.cliente_id;

    const savedMod = reqDetail.order_request_items?.[0]?.order_request_item_modificadores?.[0];
    if (!savedMod || savedMod.modificador_id !== 3 || Number(savedMod.precio_unitario) !== 20) {
      throw new Error('Modificador no persistido correctamente vía RPC: ' + JSON.stringify(reqDetail));
    }

    const { error: reqUpdErr } = await authClient
      .from('order_requests')
      .update({ nota_general: 'Actualizada desde POS post-M5' })
      .eq('id', rpcReq.request_id);
    if (reqUpdErr) throw reqUpdErr;

    const { data: cliRead, error: cliReadErr } = await authClient
      .from('clientes')
      .select('id, nombre, telefono')
      .eq('id', reqDetail.cliente_id)
      .single();
    if (cliReadErr || !cliRead) throw cliReadErr || new Error('POS no pudo leer clientes');

    const { error: cliUpdErr } = await authClient
      .from('clientes')
      .update({ nombre: 'Prueba E2E M5 Editada' })
      .eq('id', reqDetail.cliente_id);
    if (cliUpdErr) throw cliUpdErr;

    const { data: acceptRes, error: acceptErr } = await authClient.rpc('accept_order_request', {
      p_request_id: rpcReq.request_id,
      p_metodo_pago_id: 4,
      p_turno_id: 1,
    });
    if (acceptErr || acceptRes?.status !== 'success') {
      throw acceptErr || new Error('accept_order_request falló post-M5: ' + JSON.stringify(acceptRes));
    }
    createdIds.orderIdFromAccept = acceptRes.order_id;

    const { data: posOrderRes, error: posOrderErr } = await authClient.rpc('orders_create_v1', {
      p_client_request_id: 'E2E-M5-POS-' + Date.now(),
      p_cliente_id: reqDetail.cliente_id,
      p_items: [
        {
          producto_id: 102,
          nombre_producto: 'Hamburguesa Vikinga Doble',
          cantidad: 1,
          modificadores: [{ modificador_id: 3, nombre_modificador: 'Carne extra', cantidad: 1 }],
        },
      ],
      p_metodo_pago_id: 4,
      p_propina: 10,
      p_tipo_servicio_id: 1,
      p_turno_id: 1,
    });
    if (posOrderErr || posOrderRes?.status !== 'success') {
      throw posOrderErr || new Error('orders_create_v1 falló post-M5: ' + JSON.stringify(posOrderRes));
    }
    createdIds.orderIdFromPos = posOrderRes.order_id;

    const { data: readOrder, error: readOrderErr } = await authClient
      .from('orders')
      .select('id, estado_pedido, total')
      .eq('id', posOrderRes.order_id)
      .single();
    if (readOrderErr || !readOrder) throw readOrderErr || new Error('POS no pudo leer orders');

    const { error: updOrderErr } = await authClient
      .from('orders')
      .update({ estado_pedido: 'entregado' })
      .eq('id', posOrderRes.order_id);
    if (updOrderErr) throw updOrderErr;

    // Esperar breve ventana para recibir los eventos WebSocket en flight
    await new Promise((r) => setTimeout(r, 1200));

    const hasReqInsert = report.realtimeEvents.some(
      (e) => e.table === 'order_requests' && e.eventType === 'INSERT' && e.id === rpcReq.request_id
    );
    const hasReqUpdate = report.realtimeEvents.some(
      (e) => e.table === 'order_requests' && e.eventType === 'UPDATE' && e.id === rpcReq.request_id
    );
    const hasOrderInsert = report.realtimeEvents.some(
      (e) => e.table === 'orders' && e.eventType === 'INSERT' && e.id === posOrderRes.order_id
    );
    const hasOrderUpdate = report.realtimeEvents.some(
      (e) => e.table === 'orders' && e.eventType === 'UPDATE' && e.id === posOrderRes.order_id
    );

    if (!hasReqInsert || !hasReqUpdate || !hasOrderInsert || !hasOrderUpdate) {
      throw new Error(
        `Eventos Realtime faltantes post-M5 (reqInsert=${hasReqInsert}, reqUpdate=${hasReqUpdate}, orderInsert=${hasOrderInsert}, orderUpdate=${hasOrderUpdate}). Recibidos: ${JSON.stringify(report.realtimeEvents)}`
      );
    }

    report.authenticatedPosFlow = {
      reqReadAndUpdateOk: true,
      clientReadAndUpdateOk: true,
      acceptOrderRequest: acceptRes,
      ordersCreateV1: posOrderRes,
      orderReadAndUpdateOk: true,
      realtimeVerified: { hasReqInsert, hasReqUpdate, hasOrderInsert, hasOrderUpdate },
    };

    console.log('POST_M5_E2E_REPORT:' + JSON.stringify(report, null, 2));
  } finally {
    await authClient.removeChannel(channel);
    if (createdIds.orderIdFromAccept) {
      await authClient.from('tickets').delete().eq('order_id', createdIds.orderIdFromAccept);
      await authClient.from('order_items').delete().eq('order_id', createdIds.orderIdFromAccept);
      await authClient.from('orders').delete().eq('id', createdIds.orderIdFromAccept);
    }
    if (createdIds.orderIdFromPos) {
      await authClient.from('tickets').delete().eq('order_id', createdIds.orderIdFromPos);
      await authClient.from('order_items').delete().eq('order_id', createdIds.orderIdFromPos);
      await authClient.from('orders').delete().eq('id', createdIds.orderIdFromPos);
    }
    if (createdIds.requestId) {
      await authClient.from('order_requests').delete().eq('id', createdIds.requestId);
    }
    if (createdIds.clientId) {
      await authClient.from('clientes').delete().eq('id', createdIds.clientId);
    }
  }
}

run().catch((err) => {
  console.error('POST_M5_E2E_ERROR:', err);
  process.exit(1);
});
