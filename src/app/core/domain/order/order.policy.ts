import { OrderItemSnapshot, OrderSnapshot, UserRole } from './order.types';

const POS_ROLES: readonly UserRole[] = ['admin', 'gerente', 'cajero', 'mesero'];
const MANAGER_ROLES: readonly UserRole[] = ['admin', 'gerente'];

export class OrderPolicy {
  /**
   * Determina si se pueden agregar, incrementar o decrementar líneas en la orden.
   * Regla de negocio: Permitido en estados 'pendiente' y 'confirmado' mientras el pago
   * esté pendiente. Si ya fue pagado, únicamente gerente o admin pueden modificar.
   */
  static canModifyItems(order: OrderSnapshot, role: UserRole = 'mesero'): boolean {
    if (!POS_ROLES.includes(role)) {
      return false;
    }

    if (order.estado_pedido === 'cancelado' || order.estado_pedido === 'entregado') {
      return false;
    }

    if (order.estado_pago === 'pagado' || order.estado_pago === 'parcial' || order.estado_pago === 'reembolsado') {
      return MANAGER_ROLES.includes(role);
    }

    return order.estado_pedido === 'pendiente' || order.estado_pedido === 'confirmado';
  }

  /**
   * Determina si se puede alternar el tipo de servicio (Mesa / Llevar / Domicilio).
   */
  static canChangeServiceType(order: OrderSnapshot, role: UserRole = 'mesero'): boolean {
    if (!POS_ROLES.includes(role)) {
      return false;
    }

    if (order.estado_pedido === 'cancelado' || order.estado_pedido === 'entregado') {
      return false;
    }

    if (order.estado_pago === 'pagado' || order.estado_pago === 'parcial' || order.estado_pago === 'reembolsado') {
      return MANAGER_ROLES.includes(role);
    }

    return true;
  }

  /**
   * Determina si la orden completa puede ser cancelada.
   * Regla de negocio: Gerencia o administración pueden cancelar en cualquier estado
   * no cancelado; mesero o cajero solo mientras el pago y la entrega sigan pendientes.
   */
  static canCancelOrder(order: OrderSnapshot, role: UserRole = 'mesero'): boolean {
    if (!POS_ROLES.includes(role) || order.estado_pedido === 'cancelado') {
      return false;
    }

    if (order.estado_pedido === 'entregado' || order.estado_pago === 'pagado' || order.estado_pago === 'parcial') {
      return MANAGER_ROLES.includes(role);
    }

    return true;
  }

  /**
   * Determina si un ítem específico de la orden puede ser decrementado o cancelado.
   */
  static canAdjustItem(order: OrderSnapshot, item: OrderItemSnapshot, role: UserRole = 'mesero'): boolean {
    if (item.estado === 'cancelado') {
      return false;
    }
    return this.canModifyItems(order, role);
  }

  /**
   * Determina si se puede registrar el pago de la comanda.
   */
  static canRegisterPayment(order: OrderSnapshot, role: UserRole = 'cajero'): boolean {
    if (!POS_ROLES.includes(role) || order.estado_pedido === 'cancelado' || order.estado_pago === 'reembolsado') {
      return false;
    }
    return order.estado_pago !== 'pagado';
  }
}
