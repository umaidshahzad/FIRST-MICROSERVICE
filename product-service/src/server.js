require("dotenv").config()
const express=require("express")
const cors=require("cors")
const mongoose=require("mongoose")
const ProductRoutes=require("./routes/productRoutes")

const app=express()
app.use(express.json())
app.use(cors())

app.get("/health",async(req,res)=>{
     res.status(200).json({service:"Product-Service",status:"UP"})
})
app.use("/api/products",ProductRoutes)

app.use((err,req,res,next)=>{
    console.error('[Product service error]:',err.message)
    res.status(500).json({message:"Internal Server Error in Product Service"})
})

const PORT=process.env.PORT || 4002
mongoose.connect(process.env.MONGO_URI)
.then(()=>{
    console.log("Product DB connection successfull")
    app.listen(PORT,()=>{console.log(`Product DB running on ${PORT}`)})
})
.catch((err)=>{
    console.error(`error in product service : ${err.message}`)
    process.exit(1)

})
