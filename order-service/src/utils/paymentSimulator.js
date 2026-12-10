async function processPayment({ orderId, totalPrice, simulatePaymentFail = false }) {
  console.log(`[Payment] Charging Rs. ${totalPrice} for Order ${orderId}...`);

  // Simulate payment gateway taking 400ms
  await new Promise((resolve) => setTimeout(resolve, 400));

  if (simulatePaymentFail) {
    throw new Error('Payment declined by bank (simulated failure)');
  }

  if (totalPrice > 100000) {
    throw new Error('Payment declined: Exceeds Rs. 100,000 single-order limit');
  }

  console.log(`[Payment] Charge of Rs. ${totalPrice} SUCCEEDED for Order ${orderId}`);
  return { paymentStatus: 'PAID' };
}

module.exports = { processPayment };