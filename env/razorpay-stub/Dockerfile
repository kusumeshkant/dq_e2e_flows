# Local Razorpay stub (PLAN §8: "Razorpay | stub server + signed synthetic webhooks").
# Local stack and PR CI only. The backend reaches it as api.razorpay.com through a
# compose network alias and trusts its throwaway CA through NODE_EXTRA_CA_CERTS.
FROM node:24-alpine
RUN apk add --no-cache openssl
WORKDIR /stub
COPY server.mjs ./
EXPOSE 443
CMD ["node", "server.mjs"]
