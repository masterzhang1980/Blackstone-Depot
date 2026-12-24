package net.blkstone.radio;
import java.io.*;
import java.nio.file.*;
import java.security.*;
import java.security.cert.CertificateFactory;
import java.util.Base64;
class CheckTicket {
 public static void main(String[] args)throws Exception {
  var cert=CertificateFactory.getInstance("X.509").generateCertificate(System.in);
  int code=Integer.parseInt(args[1]),min=Integer.parseInt(args[2]),size=Integer.parseInt(args[3]);
  byte[] signature=Base64.getDecoder().decode(args[5]);
  var t=new UpdateTicket(args[0],code,min,size,args[4],signature,cert.getPublicKey());
  t.extract(new File(args[6]),new File(args[7]));
  try{new UpdateTicket(args[0],code+1,min,size,args[4],signature,cert.getPublicKey());throw new AssertionError("Bad build accepted");}catch(SignatureException ok){}
  if(t.verify(new File(args[7],"app.js")))throw new AssertionError("Bad file accepted");
  System.out.println("Verified release ticket, build binding, APK and UI extraction");
 }
}
