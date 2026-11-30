const express = require('express');
const Product = require('../models/Product');

const router = express.Router();

// POST /api/products
router.post('/', async (req, res) => {
  const { name, price, stock, category } = req.body;
  const createdBy=req.headers["x-user-id"]|| "system"

  if (!name || price === undefined) {
    return res.status(400).json({ message: 'Name and price are required' });
  }

  const product = await Product.create({ name, price, stock, category,createdBy });
  res.status(201).json(product);
});

// GET /api/products
router.get('/', async (req, res) => {
  const products = await Product.find().sort({ createdAt: -1 });
  res.json(products);
});

// GET /api/products/:id
router.get("/:id",async(req,res)=>{
    const found=await Product.findById(req.params.id)
    if(!found){
        return res.status(404).json({
            message:"Product not found"
        })
    }
    res.status(200).json(found)
})

router.patch("/:id/deduct-stock",async(req,res)=>{
  const {quantity}=req.body;
  if (!quantity || quantity<1){
    return res.status(400).json({message:"Quantity must be at least 1"})
  }
  const product=await Product.findOneAndUpdate(
    {_id:req.params.id,stock:{$gte:quantity}},
    {$inc:{stock:-quantity}},
    {returnDocument:"after"}

  )
  if(!product){
    const exist=await Product.findById(req.params.id);
    if(!exist){
      return res.status(400).json({message:"Product does not exist"})
    }
    return res.status(400).json({
      message: `Not enough stock. Only ${exist.stock} left.`,
    });

  }

  res.status(200).json(
    {
      productId: product._id,
    name: product.name,
    price: product.price,
    remainingStock: product.stock
    }
  )
})

module.exports = router;


