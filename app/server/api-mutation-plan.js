// Prepare an existing app handler without committing or simulating writes.
// All current mutation handlers submit exactly one D1 batch. Stop at that
// boundary, before their response reads; the API executes the captured batch.
class PreparedMutation extends Error {
  constructor(statements){super('Mutation prepared');this.statements=statements;}
}
export async function prepareMutation(db,handler,args){
  const prepared={prepare:db.prepare.bind(db),batch:async statements=>{throw new PreparedMutation(statements);}};
  try{await handler({...args,db:prepared});}
  catch(error){if(error instanceof PreparedMutation)return error.statements;throw error;}
  throw new Error('Mutation did not produce a transaction');
}
